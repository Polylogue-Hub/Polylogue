# Polylogue 2.0 Phase 1 后端 API 与 WebSocket 协议文档

> 面向前端开发对齐文档。涵盖 WP1（账号与登录重构）、WP2（两级管理员、权限矩阵、邀请码、账号级审批）、WP3（真实合并验证）、WP4（接口意图声明与四组合验证）、WP5（借出一次验收能力）、WP6（待复核结论）。
>
> **通用约定**：
> - 鉴权使用 `HttpOnly` Cookie `rt_session`（30 天无活动过期，活动时滑动续期）。
> - 所有写请求须满足同源校验（`Origin` 与 `Host` 一致）。
> - 统一错误格式：`{"error": {"code": "<error_code>", "message": "<中文提示>", "detail": {...可选}}}`。
> - 未完成老账号迁移（`needs_migration: true`）的用户访问除 `/api/auth/me`、`/api/auth/migrate`、`/api/auth/logout`、`/api/auth/sessions*` 外的所有接口，统一返回 `403 migration_required`。

---

## 一、WP1：账号、登录、多设备会话与找回

### 1.1 注册 `POST /api/auth/register`
- **权限**：公开（受邀请码限速保护）
- **请求体**：
  ```json
  {
    "invite_code": "ABCD234567",
    "username": "alice_dev",
    "name": "Alice",
    "password": "ValidPassword99",
    "confirm_password": "ValidPassword99"
  }
  ```
  - `username`：3–32 位字母/数字/下划线（唯一、注册后不可修改）
  - `password`：6–64 位，须同时含大写字母、小写字母、数字，且不在常见弱密码黑名单内（如 `Abc123`、`Passw0rd`、`Qwerty1` 等，大小写不敏感）
  - `confirm_password`：可选，若传入须与 `password` 一致
- **响应 `201`**（同时设置 `rt_session` Cookie）：
  ```json
  {
    "id": "u_...",
    "username": "alice_dev",
    "name": "Alice",
    "short": "Al",
    "color": "#BAC8FF",
    "role": "member",
    "is_admin": false,
    "disabled": false,
    "needs_migration": false,
    "monthly_limit_cny": null,
    "passkeys": [],
    "created_at": "...",
    "updated_at": "..."
  }
  ```
  - 首次使用部署时的初始管理员码注册者 `role` 为 `"owner"`；普通邀请码注册者一律为 `"member"`。
- **错误码**：`400 invalid_invite` / `invite_revoked` / `invite_expired` / `invite_exhausted` / `invite_used` / `invalid_username` / `weak_password` / `password_mismatch`、`409 username_taken`、`429 invite_rate_limited`。

### 1.2 登录 `POST /api/auth/login`
- **权限**：公开（按 `账号 + IP` 限速并逐步退避，永不永久锁定）
- **新登录请求体**：
  ```json
  { "username": "alice_dev", "password": "ValidPassword99" }
  ```
- **老账号过渡期登录请求体**（仅在 `LEGACY_LOGIN_DAYS` 过渡期内有效，默认 30 天）：
  ```json
  { "invite_code": "ABC234", "name": "LegacyAlice" }
  ```
- **响应 `200`**：同 `public_user` 对象（老账号登录时 `needs_migration: true`），设置 `rt_session` Cookie。
- **错误码**：
  - `401 invalid_credentials`（统一文案 `"用户名或密码错误"`，不泄露账号是否存在）
  - `403 account_disabled`（账号已停用）
  - `400 already_migrated` / `use_register`
  - `410 legacy_login_closed`（过渡期已结束）
  - `429 login_rate_limited`（`detail.retry_after` 为建议等待秒数）

### 1.3 老账号完成迁移 `POST /api/auth/migrate`
- **权限**：已登录（允许 `needs_migration: true`）
- **请求体**：
  ```json
  { "username": "legacy_alice", "password": "NewPassword99", "confirm_password": "NewPassword99", "name": "可选新显示名" }
  ```
- **响应 `200`**：更新后的 `public_user`（`needs_migration: false`），同时吊销该账号其他设备会话。
- **错误码**：`400 already_migrated` / `invalid_username` / `weak_password` / `password_mismatch`、`409 username_taken`。

### 1.4 当前账号与修改显示名
- `GET /api/auth/me`：返回当前 `public_user`（允许未迁移账号访问，用于前端判断是否展示迁移向导）。
- `PATCH /api/auth/me`：请求 `{"name": "新显示名"}` → `200` 更新后的 `public_user`（`username` 不可修改）。
- `POST /api/auth/logout`：退出当前设备会话并清除 Cookie → `204`。
- `GET /api/auth/passkeys`：预留通行密钥查询接口，当前返回 `{"passkeys": [], "webauthn_enabled": false}`。

### 1.5 多设备会话管理
- `GET /api/auth/sessions`（已登录）→ `200`：
  ```json
  [
    {
      "id": "sess_...",
      "device_name": "Windows · Chrome",
      "ip": "127.0.0.1",
      "created_at": "...",
      "last_active_at": "...",
      "expires_at": "...",
      "current": true
    }
  ]
  ```
- `DELETE /api/auth/sessions/{session_id}`（已登录）→ `204` 退出指定设备；不存在返回 `404 session_not_found`。
- `DELETE /api/auth/sessions`（已登录）→ `200 {"revoked": 2}` 退出除当前设备外的全部设备。

### 1.6 修改密码与一次性重置码
- `POST /api/auth/password`（已登录）：
  - 请求：`{"current_password": "...", "new_password": "...", "confirm_password": "..."}`
  - 响应 `200`：`{"ok": true, "revoked_other_sessions": 1}`（自动吊销所有其他设备会话）
  - 错误：`400 invalid_password` / `weak_password` / `password_mismatch`
- `POST /api/auth/reset-password`（公开，受限速保护）：
  - 请求：`{"username": "可选或必填用户名", "reset_code": "12位重置码", "new_password": "...", "confirm_password": "..."}`
  - 响应 `200`：`{"ok": true, "user_id": "...", "username": "..."}`（一次性码用后作废，并吊销该账号全部已有会话）
  - 错误：`400 invalid_reset_code` / `reset_code_expired` / `weak_password` / `password_mismatch`、`429 login_rate_limited`
- 服务器端 CLI 恢复主管理员：`python -m app.cli reset-owner [--db PATH]`，生成 24 小时一次性重置码并写入审计日志（`action="owner.cli_reset_code"`）。

---

## 二、WP2：两级管理员、权限矩阵、邀请码与账号级审批

所有权限经统一入口 `can(user, action, **context)` 校验。敏感操作须在请求体中附带 `confirm_password`（预留 `passkey_assertion` 字段位），未提供返回 `403 reauth_required`，密码错误返回 `403 reauth_failed`。

### 2.1 邀请码管理（长期保存不删除）
- `GET /api/invites` — 权限：`invite.list`（`owner`、`admin`）
  - 响应 `200`：列表项含 `code`, `note`, `created_by`, `created_by_name`, `created_at`, `expires_at` (`null`=长期), `max_uses` (`null`=不限), `used_count`, `remaining_uses`, `uses` (`[{user_id, username, name, used_at}]`), `status` (`active | exhausted | expired | revoked`), `revoked_at`, `revoked_by`, `revoked_by_name`。
- `POST /api/invites` — 权限：`invite.create` / `invite.create_unlimited`
  - 请求：`{"note": "备注", "ttl_days": 7, "max_uses": 1}`（`ttl_days: null` 表示长期，`max_uses: null` 表示不限；`admin` 仅允许 `1 <= ttl_days <= 30` 且 `1 <= max_uses <= 10`）
  - 响应 `200`：新建邀请码对象（新码 10 位，老 6 位码仍兼容）。
- `PATCH /api/invites/{code}` — 权限：`invite.revoke` + `invite.create`（`owner` 全部，`admin` 仅自己生成的且受限于 30 天 / 10 次）
- `DELETE /api/invites/{code}` — 权限：`invite.revoke`（`owner` 全部，`admin` 仅自己生成的）
  - 行为：**不删除记录**，将 `status` 标为 `"revoked"` 并长期保留；响应 `200` 返回更新后的邀请码对象。
- `GET /api/invites/admin-code` — 权限：`invite.admin_code`（仅 `owner`）→ `200 {"code": "...", "used": true}`
- `POST /api/invites/admin-code/rotate` — 权限：`invite.admin_code`（仅 `owner` + `confirm_password`）→ `200 {"code": "...", "rotated_at": "..."}`

### 2.2 成员与两级管理员管理
- `GET /api/users` — `owner`/`admin` 返回全部成员（含 `role`、`disabled`、`monthly_limit_cny`）；`member` 仅返回同房间成员。
- `GET /api/admin/users` — 权限：`user.list_all`（`owner`、`admin`），含 `month_cost_cny`。
- `POST /api/admin/users/{user_id}/reset-code` — 权限：`user.reset_password`（`owner` 任何人；`admin` 仅 `member`）
  - 响应 `200`：`{"code": "12位一次性重置码", "user_id": "...", "username": "...", "expires_at": "..."}`
- `POST /api/admin/users/{user_id}/disable` / `POST /api/admin/users/{user_id}/enable` — 权限：`user.disable`（`owner` 可停用 `admin`/`member`，不可停用 `owner`；`admin` 仅可停用 `member`）。停用立即清空会话并断开 WebSocket。
- `DELETE /api/admin/users/{user_id}` — 权限：`user.delete`（仅 `owner` + `confirm_password`，不可删除 `owner`）→ `204`。
- `PUT /api/admin/users/{user_id}/budget` — 权限：`user.set_budget`（`owner` 不限；`admin` 不超过单人上限和团队总预算）
  - 请求：`{"monthly_limit_cny": 100.0}` → `200` 更新后的 `public_user`。
- `PUT /api/admin/users/{user_id}/role` — 权限：`admin.grant_revoke`（仅 `owner` + `confirm_password`）
  - 请求：`{"role": "admin" | "member", "confirm_password": "..."}`
  - 效果：即时向目标用户所有 WebSocket 连接推送 `role_changed` 事件（撤权时 `close_admin_ui: true`），向全部管理员推送 `admin_notice` 事件。

### 2.3 主管理员转让（两步确认）
- `POST /api/admin/owner/transfer` — 权限：`owner.transfer`（仅 `owner` + `confirm_password`）
  - 请求：`{"target_user_id": "u_...", "confirm_password": "..."}` → `200` 待确认转让对象（24 小时有效），向目标推送 `owner_transfer_pending`。
- `GET /api/admin/owner/transfer` — 发起方/接收方/`owner` 可查询 → `200 {"pending": ... | null}`。
- `POST /api/admin/owner/transfer/accept` — 仅接收方确认 → `200 {"new_owner": ..., "former_owner": ...}`（原 `owner` 自动变为 `admin`）。
- `POST /api/admin/owner/transfer/cancel` — 发起方或接收方取消 → `204`。

### 2.4 团队预算上限、全局设置与审计日志
- `GET /api/admin/budgets`（`owner`、`admin`）/ `PATCH /api/admin/budgets`（仅 `owner`）
  - 字段：`team_budget_cny`, `per_user_limit_cny`。
- `GET /api/admin/settings`（`owner`、`admin`）/ `PATCH /api/admin/settings`（仅 `owner` + `confirm_password`）
  - 字段：`default_model`, `egress_whitelist`, `compliance_strict`, `high_cost_modes_enabled`。
- `GET /api/audit-logs?limit=200` — `owner`/`admin` 看全部，`member` 仅看与自己相关的审计记录。
- `GET /api/audit-logs/export?format=json|csv` — 权限：`audit.export`（仅 `owner`）。
- `DELETE /api/audit-logs` — 任何人调用一律返回 `403 forbidden`（审计日志不可删除）。
- `DELETE /api/sessions/{rid}?confirm=true` — 房主删除自己房间无需 `confirm`；`owner` 删除他人房间须在请求体提交 `confirm_password` 并传 `confirm=true`（缺少确认参数时 `400 confirm_required`），`admin`/`member` 返回 `403`。

### 2.5 账号级审批（变更点）
- `GET /api/sessions/{rid}/approvals`：`owner` 可跨房间访问；`admin` 仅限所在房间。
- `POST /api/sessions/{rid}/approvals`：新增可选字段 `kind` 支持 `"git_merge" | "git_push" | "delete" | "budget_increase" | "shell_command" | "file_edit" | "other"`，以及 `worktree_id`、`run_id`、`require_reauth`。
- `POST /api/sessions/{rid}/approvals/{aid}/decide`：
  - 权限：`approval.decide`（Agent 主人、房主、`owner` 全房间、`admin` 仅自己所在房间）。
  - 请求新增：`confirm_password`（高风险类型 `git_merge`、`git_push`、`delete`、`budget_increase` 或 `require_reauth: true` 批准时必填；拒绝不需要密码）。
  - 响应新增记录字段：`decided_by`, `decided_by_name`, `decided_device`, `decided_session_id`, `decided_at`。
  - 并发冲突返回 `409 approval_resolved`，`error.message` 含处理人与设备，`error.detail` 含 `{decided_by, decided_by_name, decided_device, decided_at, status}`。
  - 若绑定了 `run_id` 且分支已更新，返回 `409 recheck_required`。
  - 处理成功后向该账号所有设备推送 `approval_synced` 事件。

---

## 三、WP3：真实合并验证（创新点 A）

### 3.1 配置房间服务器端镜像仓库 `POST /api/sessions/{rid}/repo/mirror`
- **权限**：房主或 `owner`
- **请求**：`{"remote_url": "https://.../repo.git", "test_command": "pytest -q", "push_enabled": true}`
- **响应 `200`**：更新后的房间 session 对象（新增 `server_repo_configured`, `test_command`, `push_enabled`）。

### 3.2 触发真实合并验证 `POST /api/sessions/{rid}/worktrees/{wid}/verify`
- **权限**：房间成员
- **请求**（可选）：`{"fetch": true, "test_command": "可选覆盖命令"}`
- **响应 `200`**：
  ```json
  {
    "test_run": {
      "id": "...",
      "session_id": "r_...",
      "worktree_id": "wt_...",
      "target_ref": "refs/heads/main",
      "source_ref": "refs/heads/task/demo",
      "base_sha": "...",
      "head_sha": "...",
      "candidate_sha": "...",
      "recipe": "cmd:pytest -q",
      "verdict": "passed",
      "detail": "...",
      "tested_without_suite": false,
      "created_by": "u_...",
      "created_at": "..."
    },
    "worktree": { "...": "...", "tested_sha": "...", "last_run_id": "..." }
  }
  ```
  - 未配置 `test_command` 时，`recipe` 为 `"merge-only"`，`tested_without_suite` 为 `true`，`detail` 明确标注 `"未跑测试"`。
- **错误码**：`400 mirror_not_configured`、`404 worktree_not_found`、`409 branch_not_found`。

### 3.3 查询测试记录 `GET /api/sessions/{rid}/test-runs?worktree_id=...`
- **权限**：房间成员 → `200` `test_run` 列表（按时间倒序）。

### 3.4 原子发布合并 `POST /api/sessions/{rid}/worktrees/{wid}/merge`
- **权限**：房主或该 Worktree 归属人
- **请求**（可选）：`{"reason": "...", "run_id": "...", "approval_id": "...", "confirm_password": "...", "push_remote": true}`
- **行为**：
  - **已配置镜像仓库**：校验工作副本、分支及房间当前测试配方与通过的 `run_id` 匹配；须提供当场密码或与该工作副本及记录绑定的已批准合并审批 → 原子校验 `base_sha`/`head_sha` 未变并推进目标分支（若 `push_remote=true`，先执行 `git push origin <candidate>:<target> --force-with-lease=<target>:<base_sha>`）→ 返回 Worktree（`source: "verified"`, `merged_sha`, `tested_sha`, `publish_result: "merged" | "already_merged"`）。
  - **未配置镜像仓库**：沿用手工登记行为，Worktree 标注 `source: "manual"`。
- **错误码**：`409 verification_required` / `recheck_required` / `merge_blocked` / `approval_not_approved` / `run_mismatch`、`502 push_failed`（推送失败不改变本地镜像和 Worktree 状态）。

---

## 四、WP4：接口意图声明与四组合验证（创新点 B）

OpenAPI 标识格式：`METHOD /path`、`METHOD /path#field`、`METHOD /path#field=enum_value`（如 `GET /api/items#mode=detail`）。

- `POST /api/sessions/{rid}/worktrees`：支持附加 `intent_uses: string[]`、`intent_changes: string[]`。
- `PUT /api/sessions/{rid}/worktrees/{wid}/intent`（房主或 Worktree 归属人）：
  - 请求：`{"uses": ["GET /api/items#mode=detail"], "changes": []}`
  - 响应 `200`：`{"worktree": {...含 intent_alerts}, "conflicts": [...]}`
  - 冲突时自动向**双方** Worktree 写入 `intent_alerts` 并推送 `intent_conflict` WS 事件。
  - 错误：`400 invalid_intent_ref`。
- `POST /api/sessions/{rid}/openapi-diff`（房间成员）：
  - 请求：`{"before": <openapi.json>, "after": <openapi.json>}`
  - 响应 `200`：`{"changes": [{"ref", "change", "detail"}], "refs": [...]}`（自动识别删除/改名的路径、参数/字段、枚举值）。
- `POST /api/sessions/{rid}/worktrees/combo-verify`（房间成员）：
  - 请求：`{"worktree_a_id": "wt_a", "worktree_b_id": "wt_b", "fetch": false, "test_command": "可选"}`
  - **仅允许对存在声明冲突的一对 Worktree 执行**；无声明冲突返回 `400 no_declared_conflict`。
  - 响应 `200`：含 `combinations: {baseline, only_a, only_b, both}`（每项含 `verdict`, `candidate_sha`, `output`）、`interaction_failure`、`reproducible_failure`、`advisory_note`。
- `GET /api/sessions/{rid}/combo-runs`（房间成员）→ `200` 组合验证历史列表。

---

## 五、WP5：借出一次验收能力（创新点 C）

- `POST /api/sessions/{rid}/private-verifications`（房间成员）：
  - 请求：`{"op": "verify", "owner_id": "u_b", "candidate_sha": "...", "test_suite_name": "compat-v1", "budget_limit_cny": 10.0, "ttl_minutes": 60, "worktree_id": "可选", "link_id": "可选"}`
  - 仅接受 `op: "verify"`；响应 `201`，状态为 `pending_approval`，向用例主人 B 推送 `private_verify_requested`。
- `GET /api/sessions/{rid}/private-verifications`（房间成员）→ `200` 列表（自动将超时项转为 `expired`）。
- `POST /api/sessions/{rid}/private-verifications/{vid}/decide`（**仅用例主人 B**）：
  - 请求：`{"decision": "approve" | "reject", "link_id": "可选", "note": "可选"}`
  - 响应 `200`：B 节点在线时状态为 `queued`，离线时为 `waiting_for_owner_online`（等待 B 上线）。
  - 错误：`403 forbidden`、`409 verify_expired` / `verify_closed`。
- `POST /api/sessions/{rid}/private-verifications/{vid}/revoke`（**仅用例主人 B**）→ `200`（状态改为 `revoked`）。
- 配置私有套件并能访问用例目录的节点轮询 `POST /api/links/poll?private_verify_ready=true`，其余节点只领取普通任务（Header `X-Polylogue-Node`）：
  - 响应：`{"job": ... | null, "verify_job": ... | null}`。B 节点上线轮询时自动领取 `waiting_for_owner_online` / `queued` 的未过期验收任务。
- 节点回传结果 `POST /api/links/verify/{vid}/finish`（Header `X-Polylogue-Node`）：
  - 请求（严格限定 4 字段，禁止附加字段）：
    ```json
    {
      "case_id": "compat-v1",
      "passed": true,
      "sanitized_summary": "3/3 cases passed",
      "commit_sha": "aaaa1111"
    }
    ```
  - 迟到旧提交结果：标记 `status: "stale_ignored"`, `stale_ignored: true`，**不覆盖**针对新提交的验收结果。
  - 错误：`400 invalid_request`（含多余字段）、`409 verify_revoked` / `verify_expired` / `commit_mismatch`。

---

## 六、WP6：待复核结论（创新点 D）

- `GET /api/sessions/{rid}/reviews?status=valid|needs_review`（房间成员）→ `200` 审阅结论列表。
- `POST /api/sessions/{rid}/reviews`（房间成员）：
  - 请求：`{"text": "旧客户端仍能登录", "verified_sha": "...", "depends_files": ["auth.py"], "depends_apis": ["POST /api/auth/login"], "test_case_id": "...", "worktree_id": "可选", "owner_id": "可选默认自己"}`
  - 响应 `201`：结论对象（`status: "valid"`）。
- `POST /api/sessions/{rid}/reviews/{cid}/reconfirm`（结论负责人或房主）：
  - 请求：`{"verified_sha": "新SHA", "test_case_id": "可选", "note": "可选"}` → `200`（`status` 恢复为 `"valid"`）。
- `POST /api/sessions/{rid}/reviews/check-stale`（房间成员）：
  - 请求：`{"new_sha": "...", "changed_files": [], "changed_apis": []}`
  - 响应 `200`：`{"marked_count": 1, "marked": [...]}`。
  - 同时，每次执行 WP3 `verify` 或更新 WP4 `intent` 变更时会自动计算受影响结论并标为 `needs_review`。

---

## 七、WebSocket 端点与新增事件

### 7.1 新增用户级连接 `WS /ws/user`
- 鉴权：同源 `Origin` + `rt_session` Cookie（失败关闭码 `4401`）。
- 建连首帧：`{"type": "hello", "user": <public_user>}`。
- 账号被停用/删除或会话失效时服务端立即断开连接。

### 7.2 新增推送事件（同时发往 `/ws/user` 及相关 `/ws/sessions/{rid}`）

| 事件 `type` | 触发时机 | 关键字段 |
|---|---|---|
| `role_changed` | 授予/撤销管理员或主管理员转让 | `user_id`, `old_role`, `new_role`, `close_admin_ui`（撤为 `member` 时为 `true`，前端须即时关闭管理页） |
| `admin_notice` | 授予/撤销管理员时通知全体管理员 | `action`, `actor_id`, `actor_name`, `target_id`, `target_name`, `old_role`, `new_role` |
| `owner_transfer_pending` | 发起主管理员转让时通知接收方 | `transfer` (`from_user_id`, `to_user_id`, `expires_at`) |
| `approval_requested` | 新审批到达时推送给该账号全部设备 | `session_id`, `approval` |
| `approval_synced` | 审批在一处处理后同步到全部设备 | `session_id`, `approval_id`, `status`, `decision`, `decided_by`, `decided_by_name`, `decided_device`, `decided_at`, `message` |
| `test_run` | WP3 合并验证完成 | `test_run` |
| `intent_conflict` | WP4 检测到接口意图冲突 | `session_id`, `conflicts` |
| `combo_verification` | WP4 四组合验证完成 | `combo_run` |
| `private_verify_requested` | WP5 向用例主人发起私有验收申请 | `verification` |
| `private_verify_updated` | WP5 审批/拒绝/撤销状态变更 | `verification` |
| `private_verify_completed` | WP5 节点回传脱敏验收结果 | `verification` |
| `review_conclusion` | WP6 新增或重新确认审阅结论 | `conclusion` |
| `review_stale` | WP6 结论因新提交/接口变动变为待复核 | `session_id`, `conclusion`, `reason` (`from_sha`, `to_sha`, `diff_range`, `changed_files`, `matched_apis`) |
| `reviews_updated` | WP6 房间内批量待复核通知 | `stale_ids`, `conclusions` |
