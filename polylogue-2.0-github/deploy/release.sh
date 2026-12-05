#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }
managed=(backend frontend node .dockerignore .env.example docker-compose.yml deploy/Dockerfile deploy/Caddyfile deploy/caddy-entrypoint.sh deploy/backend.env.example deploy/DEPLOY.md LICENSE NOTICE)
action=${1:-}
case "$action" in
  deploy) (($# == 3)) || fail 'Usage: release.sh deploy PROJECT_DIR COMPOSE_PROJECT' ;;
  rollback) (($# == 2)) || fail 'Usage: release.sh rollback BACKUP_DIR' ;;
  *) fail 'Expected deploy or rollback' ;;
esac

if [[ $action == deploy ]]; then
  project_dir=$(cd -- "$2" && pwd -P)
  project=$3
  stage=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
  [[ $stage != "$project_dir" ]] || fail 'Extract the release into a separate temporary directory'
else
  backup=$(cd -- "$2" && pwd -P)
  [[ -f $backup/ready && ! -e $backup/rolled-back ]] || fail 'A complete deployment backup is required'
  mapfile -t meta < "$backup/meta"
  project_dir=${meta[0]}
  project=${meta[1]}
  backend_image=${meta[2]}
  app_volume=${meta[3]}
fi
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'Invalid Compose project'
cd -- "$project_dir"
[[ -s .env && -s deploy/backend.env && -f docker-compose.yml ]] || fail 'Existing production configuration is required'
backup_root="$(dirname -- "$project_dir")/.${project}-release-backups"
mkdir -p -m 700 -- "$backup_root"
[[ -O $backup_root && $(stat -c '%a' "$backup_root") == 700 ]] || fail 'Backup directory must be owned by the operator and have mode 700'
exec 9>"$backup_root/lock"
flock -n 9 || fail 'Another Polylogue release is running'
compose=(docker compose -p "$project" -f "$project_dir/docker-compose.yml" --env-file "$project_dir/.env")

snapshot() {
  local volume=$1 output=$2
  local writers
  writers=$(docker ps -q --filter "volume=$volume")
  [[ -z $writers ]] || fail "A running container still mounts $volume"
  docker run --rm --pull never --network none --user 0:0 \
    --mount "type=volume,src=$volume,dst=/snapshot,readonly" --entrypoint tar "$backend_image" \
    --numeric-owner -C /snapshot -cf - . > "$output.partial"
  tar -tf "$output.partial" >/dev/null
  mv -- "$output.partial" "$output"
}

if [[ $action == deploy ]]; then
  "${compose[@]}" config --quiet
  "${compose[@]}" ps
  backend=$("${compose[@]}" ps -q backend)
  caddy=$("${compose[@]}" ps -q caddy)
  [[ -n $backend && -n $caddy ]] || fail 'Expected running backend and caddy containers'
  for container in "$backend" "$caddy"; do
    [[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$container") == "$project_dir/docker-compose.yml" ]] \
      || fail 'Production uses different Compose files; reconcile the configuration before deploying'
  done

  # Keep the production env files out of the candidate Docker contexts.
  candidate=(docker compose -p "$project" --env-file "$project_dir/.env" -f "$stage/docker-compose.yml")
  [[ ! -e $stage/deploy/backend.env ]] || fail 'Candidate contains a production env file'
  ln -s -- "$project_dir/deploy/backend.env" "$stage/deploy/backend.env"
  "${candidate[@]}" config --quiet
  # Compare the candidate with the running mounts without printing resolved secrets.
  python3 - "$backend" "$caddy" <("${candidate[@]}" config --format json) <<'PY'
import json
import subprocess
import sys

with open(sys.argv[3]) as stream:
    candidate = json.load(stream)
running = json.loads(subprocess.check_output(["docker", "inspect", *sys.argv[1:3]]))

def require(condition, message):
    if not condition:
        raise SystemExit(message)

for service, container in zip(("backend", "caddy"), running):
    config = candidate["services"][service]
    expected = {
        mount["target"]: ("volume", candidate["volumes"][mount["source"]]["name"], True)
        for mount in config["volumes"]
    }
    actual = {mount["Destination"]: (mount["Type"], mount["Name"] if mount["Type"] == "volume" else mount["Source"], mount["RW"])
              for mount in container["Mounts"]}
    require(actual == expected, f"{service}: candidate mounts differ from production")
    expected_ports = {f'{port["target"]}/{port["protocol"]}': str(port["published"]) for port in config.get("ports", [])}
    actual_ports = container["HostConfig"]["PortBindings"] or {}
    require(set(expected_ports) == set(actual_ports) and
            all(len(bindings) == 1 and bindings[0]["HostIp"] in ("", "0.0.0.0")
                and bindings[0]["HostPort"] == expected_ports[key]
                for key, bindings in actual_ports.items()), f"{service}: production port bindings differ")
PY

  app_volume=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$backend")
  caddy_data=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$caddy")
  caddy_config=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/config"}}{{.Name}}{{end}}{{end}}' "$caddy")
  backend_image=$(docker inspect -f '{{.Image}}' "$backend")
  backend_ref=$(docker inspect -f '{{.Config.Image}}' "$backend")
  caddy_image=$(docker inspect -f '{{.Image}}' "$caddy")
  caddy_ref=$(docker inspect -f '{{.Config.Image}}' "$caddy")
  backup=$(mktemp -d "$backup_root/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
  printf 'Backup directory: %s\n' "$backup"
  cp -- "${BASH_SOURCE[0]}" "$backup/release.sh"
  printf '%s\n' "$project_dir" "$project" "$backend_image" "$app_volume" "$backend_ref" "$caddy_image" "$caddy_ref" > "$backup/meta"
  rollback_tag="polylogue-backup:$(basename "$backup")"
  docker image tag "$backend_image" "${rollback_tag}-backend"
  docker image tag "$caddy_image" "${rollback_tag}-caddy"
  tar -C "$project_dir" --exclude=.git --exclude=node_modules --exclude=__pycache__ --exclude=.venv -cpf "$backup/project.tar" .
  tar -tf "$backup/project.tar" ./deploy/backend.env ./.env >/dev/null
  mkdir "$backup/original"
  for path in "${managed[@]}"; do
    if [[ -e $path || -L $path ]]; then
      mkdir -p -- "$backup/original/$(dirname -- "$path")"
      cp -a -- "$path" "$backup/original/$path"
    fi
  done

  # Build under a separate project name while the existing site is running.
  docker compose -p "${project}-release-candidate" --env-file "$project_dir/.env" -f "$stage/docker-compose.yml" build
  trap '"${compose[@]}" start backend caddy' ERR
  "${compose[@]}" stop -t 30 caddy backend
  snapshot "$app_volume" "$backup/app-data.tar"
  snapshot "$caddy_data" "$backup/caddy-data.tar"
  snapshot "$caddy_config" "$backup/caddy-config.tar"
  tar -tf "$backup/app-data.tar" ./roundtable.db >/dev/null
  if tar -tf "$backup/app-data.tar" ./workbench/.vault-key >/dev/null 2>&1; then
    printf '%s\n' 'Verified roundtable.db and workbench/.vault-key in the snapshot'
  else
    printf '%s\n' 'Verified roundtable.db. No .vault-key entry was present in the snapshot.'
  fi
  touch "$backup/ready"
  printf '%s\n' "$backup" > "$backup_root/latest.tmp"
  mv -f -- "$backup_root/latest.tmp" "$backup_root/latest"
  trap 'printf "Deployment interrupted. Rollback: bash %q rollback %q\n" "$backup/release.sh" "$backup" >&2' ERR
  displaced="$backup/replaced"
  source_dir=$stage
else
  [[ $(cat "$backup_root/latest") == "$backup" && ! -e $backup/rolled-back ]] || fail 'Use the latest deployment backup, before rollback'
  docker volume inspect "$app_volume" >/dev/null
  backend_ref=${meta[4]}
  caddy_image=${meta[5]}
  caddy_ref=${meta[6]}
  tar -tf "$backup/app-data.tar" ./roundtable.db >/dev/null
  docker image inspect "$backend_image" "$caddy_image" >/dev/null
  "${compose[@]}" stop -t 30 caddy backend
  if [[ ! -f $backup/post-release-app-data.tar ]]; then
    snapshot "$app_volume" "$backup/post-release-app-data.tar"
  fi
  docker run --rm -i --pull never --network none --user 0:0 \
    --mount "type=volume,src=$app_volume,dst=/snapshot" --entrypoint /bin/sh "$backend_image" \
    -ec 'find /snapshot -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +; tar --numeric-owner -C /snapshot -xf -' \
    < "$backup/app-data.tar"
  displaced=$(mktemp -d "$backup/rollback-replaced-XXXXXX")
  source_dir="$backup/original"
fi

for path in "${managed[@]}"; do
  if [[ -e $path || -L $path ]]; then
    mkdir -p -- "$displaced/$(dirname -- "$path")"
    if [[ $path == docker-compose.yml ]]; then
      cp -a -- "$path" "$displaced/$path"
    else
      mv -- "$path" "$displaced/$path"
    fi
  fi
  if [[ -e $source_dir/$path || -L $source_dir/$path ]]; then
    if [[ $path == docker-compose.yml ]]; then
      compose_tmp=$(mktemp "$project_dir/.polylogue-compose-XXXXXX")
      cp -a -- "$source_dir/$path" "$compose_tmp"
      mv -fT -- "$compose_tmp" "$path"
    else
      cp -a -- "$source_dir/$path" "$path"
    fi
  fi
done

if [[ $action == deploy ]]; then
  "${compose[@]}" config --quiet
  "${compose[@]}" up -d --build --wait --wait-timeout 180
else
  docker image tag "$backend_image" "$backend_ref"
  docker image tag "$caddy_image" "$caddy_ref"
  "${compose[@]}" config --quiet
  "${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 180
  touch "$backup/rolled-back"
fi
"${compose[@]}" ps
printf 'Backup directory: %s\n' "$backup"
