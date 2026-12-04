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
  tar -xzf /tmp/polylogue-collab-server-2026-12-04.tar.gz -C "$RELEASE"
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
  GATEWAY=$( "${dc[@]}" exec -T caddy printenv GATEWAY_USER 2>/dev/null || true )
  if [ -n "$GATEWAY" ]; then   # 启用了旧门禁：需要网关账号
    curl --noproxy '*' --connect-to "$SITE:443:127.0.0.1:443" \
      --user "$GATEWAY" --fail --silent --show-error --max-time 15 \
      --output /dev/null --write-out 'Caddy HTTPS %{http_code}\n' "https://$SITE/"
  else                          # 默认不启用门禁：直接访问
    curl --noproxy '*' --connect-to "$SITE:443:127.0.0.1:443" \
      --fail --silent --show-error --max-time 15 \
      --output /dev/null --write-out 'Caddy HTTPS %{http_code}\n' "https://$SITE/"
  fi
  "${dc[@]}" logs --tail=5 caddy | grep -E 'gateway: (disabled|basic auth enabled)' || true
)
```

未启用门禁时最后一行会打印 `gateway: disabled`，`curl` 不再要求输入网关密码。最后用浏览器登录 Polylogue，确认已有会话能打开，新建测试会话，并在联通节点执行一次经批准的测试任务。

## 3.1 本次版本（v9 第一阶段）升级说明

0. **网关门禁改为可选（默认关闭）。** 以前访问站点要先输一组 Caddy 网关账号密码。现在默认不再需要：`.env` 里的 `GATEWAY_USER`、`GATEWAY_HASH`、`GATEWAY_TOKEN` 留空即可，启动后 Caddy 日志会打印 `gateway: disabled`。登录由 Polylogue 自己的账号体系负责（邀请码注册、用户名 + 密码登录、限速与审计）。需要额外一层访问控制时，把这三项填上即可恢复旧门禁——门禁只是多一层访问控制，不是登录方式。升级时旧的 `.env` 里如果还留着这三项，会被继续启用；想省去这一步就把它们清空。

1. **数据库自动迁移。** 后端启动时自动建 `audit_logs`、`test_runs` 两张新表，并把旧用户换算为角色：原管理员成为“主管理员”，其余旧管理员转为“授权管理员”，其他人是普通成员。幂等，可重复启动。升级前请确认第 3 步的备份已完成。
2. **登录方式变了。** 新成员用邀请码在网页注册时自定用户名和密码；此后在任何设备都用用户名 + 密码登录。**老账号**仍可用原来的“名字 + 邀请码”登录，登录后会被要求设置用户名和密码；过渡期默认 30 天，由 `deploy/backend.env` 的 `LEGACY_LOGIN_DAYS` 控制，设为 `0` 立即关闭。
3. **初始管理员码可更换。** 主管理员可在“设置 → 邀请码管理”里查看并更换初始管理员码（`deploy/backend.env` 的 `ADMIN_INVITE_CODE` 仍作为部署默认值）。
4. **主管理员自救。** 主管理员忘记密码或丢了设备时，在服务器上运行：
   ```bash
   docker compose -p "$COMPOSE_PROJECT" -f docker-compose.yml --env-file .env      exec -T backend python -m app.cli reset-owner
   ```
   会打印一次性重置码（24 小时内有效，用后作废），并写入审计。这是唯一不经过网页的管理员恢复通道。
5. **新增环境变量。** `deploy/backend.env` 增加 `LEGACY_LOGIN_DAYS=30`；`ADMIN_INVITE_CODE` 建议改用 10 位。
6. **合并语义变化。** 配置了服务器端镜像仓库的房间，“合并”会先在临时工作副本中真实合并并运行房间配置的测试命令，通过后由服务端原子推送到主分支；未配置的房间保留原“手工登记”方式并在界面标注。服务器端仓库需要能对远端执行 push 的凭证；没有凭证时合并会明确报错且不改变状态。
7. **本轮未包含。** 通行密钥（界面显示“即将支持”）、Web Push 推送、房间事件补拉。

## 回滚

将下方路径替换为本次上线输出的 `Backup directory`。回滚把应用数据恢复到上线前，当前数据另存为 `post-release-app-data.tar`。Caddy 继续使用当前证书与配置卷，两个卷的上线前备份也在同一目录。上线确认前保留备份和已标记的旧镜像。

```bash
BACKUP='/替换为本次上线输出的完整备份目录'
bash "$BACKUP/release.sh" rollback "$BACKUP"
```
