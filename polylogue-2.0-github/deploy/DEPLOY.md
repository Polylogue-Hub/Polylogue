# Polylogue 服务器上线手册

以下命令在部署目标服务器的终端中运行（需具备 Docker 权限）。将下文中的 `https://polylogue.example.com` 替换为你的实际域名或公网地址。上线脚本基于原有单 Compose 文件的 `backend` 和 `caddy` 部署。备份目录在项目目录的上一级，运行账号需要在那里创建目录。在线构建完成后，脚本会短暂停止服务来备份 SQLite、密钥、附件和 Caddy 卷。

## 1. 上传并校验

将发布包上传到 `/tmp/polylogue-release.tar.gz` 并核对 SHA-256，看到 `OK` 后继续。

## 2. 确认现有项目

```bash
docker compose version
docker ps --format 'table {{.Names}}\t{{.Label "com.docker.compose.service"}}\t{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.project.working_dir"}}'
```

在输出中定位同属 Polylogue 的 `backend`、`caddy` 两行。将其最后两列对应的工作目录和项目名填入下方变量。如服务器在 Compose、Caddy 路由或端口上有自定义配置，先比对并合入新版模板。脚本会核对运行容器的 Compose 文件、命名卷和端口。

```bash
PROJECT_DIR='/替换为实际项目目录'
COMPOSE_PROJECT='替换为实际项目名'
```

## 3. 备份并上线

```bash
(
  set -eu
  RELEASE=$(mktemp -d /tmp/polylogue-release.XXXXXX)
  tar -xzf /tmp/polylogue-collab-server-2026-11-28.tar.gz -C "$RELEASE"
  bash "$RELEASE/deploy/release.sh" deploy "$PROJECT_DIR" "$COMPOSE_PROJECT"
)
```

记录脚本输出的 `Backup directory`。脚本先验证当前 Compose 和候选配置、备份项目和固定旧镜像，再在线预构建。停止服务后备份 `/data` 和 Caddy 的两个卷，确认备份可读后才替换代码并运行 `docker compose config --quiet` 和 `docker compose up -d --build --wait`。项目原有 `.env`、`deploy/backend.env` 和卷名保留。数据备份包含现有 `roundtable.db` 及同卷的 `workbench/.vault-key`（如有），保存在权限为 700 的备份目录中。

## 4. 验收

```bash
(
  set -eu
  cd "$PROJECT_DIR"
  dc=(docker compose -p "$COMPOSE_PROJECT" -f docker-compose.yml --env-file .env)
  "${dc[@]}" ps
  "${dc[@]}" logs --tail=60 backend caddy
  "${dc[@]}" exec -T backend python - <<'PY'
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

home = "http://127.0.0.1:8000"
with urlopen(home + "/openapi.json", timeout=5) as response:
    routes = json.load(response)["paths"]
for path in ("/api/sessions", "/api/role-presets", "/api/extensions/upload"):
    assert path in routes, path
try:
    urlopen(home + "/api/sessions", timeout=5)
except HTTPError as error:
    assert error.code == 401, error.code
else:
    raise SystemExit("Expected session authentication")
assert Path("/data/roundtable.db").is_file()
assert Path("/data/workbench/.vault-key").is_file()
print("Backend, collaboration routes and data paths OK")
PY
  SITE=$( "${dc[@]}" exec -T caddy printenv SITE_HOST )
  GATEWAY=$( "${dc[@]}" exec -T caddy printenv GATEWAY_USER )
  curl --noproxy '*' --connect-to "$SITE:443:127.0.0.1:443" \
    --user "$GATEWAY" --fail --silent --show-error --max-time 15 \
    --output /dev/null --write-out 'Caddy HTTPS %{http_code}\n' "https://$SITE/"
)
```

`curl` 会提示输入既有的站点网关密码。最后用浏览器登录 Polylogue，确认已有会话能打开，新建测试会话，并在联通节点执行一次经批准的测试任务。

## 回滚

将下方路径替换为本次上线输出的 `Backup directory`。回滚把应用数据恢复到上线前，当前数据另存为 `post-release-app-data.tar`。Caddy 继续使用当前证书与配置卷，两个卷的上线前备份也在同一目录。上线确认前保留备份和已标记的旧镜像。

```bash
BACKUP='/替换为本次上线输出的完整备份目录'
bash "$BACKUP/release.sh" rollback "$BACKUP"
```
