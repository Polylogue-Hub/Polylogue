# Polylogue 2.2 架构演进路线图（工程排期版）

> 适用分支：`feat/polylogue-2.1` 之后的 2.2 迭代。
> 依据：《Polylogue 2.0 → 团队级 AgentOS 完整改进方案》第 3.2 节（多人多机四个核心模块）、4.2 节（合并队列 + 批量与二分）、7.5 节（移动工作站：推送、弱网发件箱、事件补拉）、第十章（小助手小波）、第十四章（落地路线图），以及当前 `backend/app/` 与 `frontend/src/` 的实际代码。
> 前端已提供对应的可视化入口：`/agent-map`（Agent 地图、合并队列、同步状态、本路线图卡片）与全局小助手「小波 Polly」。

## 0. 现状基线（已核对代码）

| 领域 | 现状 | 代码位置 | 2.2 需要解决的问题 |
| --- | --- | --- | --- |
| 房间实时事件 | 每个房间一个进程内 `state.sockets[rid] = {queue: uid}`，`state.send()` 逐个 `put_nowait`；连接时推送完整快照 | `workbench_state.py` `send/emit/online`，`workbench_api.py` `socket_view` | 断线期间的事件丢失，只能靠重连快照兜底；队列满时静默丢弃；无单调序号 |
| 用户级通道 | `state.user_sockets[uid]` 进程内集合 | `api.py` `user_socket` | 多实例时撤权/通知只到达本实例连接 |
| 在线状态 | `online(rid)` 取本进程 sockets 的 uid 集合 | `workbench_state.py:282` | 多实例时在线成员不全 |
| 登录限速 | `LoginRateLimiter` 进程内 `OrderedDict`，按（账号, IP）渐进退避 | `auth.py:393` | 多实例时可被轮询绕过；重启即清零 |
| 合并验证 | 单个 worktree：临时 worktree 合并 → 隔离测试 → `update-ref --stdin` 原子发布 + 回执引用；按仓库进程锁 | `merge_verify.py` | 只能逐个验证，N 个分支要跑 N 次；没有批量与二分 |
| 联通节点 | `links` 记录 + `seen_at` 心跳，20 秒判离线；`link_jobs` 状态机 queued → claimed → completed | `links.py` | 无租约过期回收、无 fencing，节点掉线后任务卡在 claimed |
| 发件箱 | 前端 `localStorage` 发件箱，按 `client_id` 去重补发 | `frontend/src/state/outbox.ts` | 仅覆盖消息发送；无事件补拉游标 |
| Service Worker | 只缓存应用外壳 | `frontend/public/sw.js` | 无 `push` / `notificationclick` 处理 |

原则不变：**单机 SQLite + 无外部依赖仍是默认部署形态**；所有 2.2 能力都必须在“没有 Redis、没有 VAPID 密钥”的环境下自动降级为当前行为，并且现有 51 项后端测试保持通过。

---

## 模块 1：Web Push 与房间事件断线补拉

### 1.1 目标
- 待审批、任务完成、被 @、预算预警可推送到已安装 PWA 的手机/桌面（iOS 16.4+ 需先“添加到主屏幕”）。
- 断线重连时按事件序号补拉，不再整页刷新快照；与移动端离线发件箱对齐，做到“发不丢、收不漏、不重复”。

### 1.2 数据模型

```sql
-- 房间事件日志：每个房间单调递增 seq（与 messages 表同一思路）
CREATE TABLE IF NOT EXISTS room_events (
  room       TEXT    NOT NULL,
  seq        INTEGER NOT NULL,          -- 房间内单调递增，从 1 开始
  type       TEXT    NOT NULL,          -- post / task / task_delta(仅终态) / worktree / approval / presence ...
  visibility TEXT    NOT NULL DEFAULT 'room',  -- room | user:<uid>（私有上下文事件只给本人）
  value      TEXT    NOT NULL,          -- JSON
  created_at TEXT    NOT NULL,
  PRIMARY KEY (room, seq)
);
CREATE INDEX IF NOT EXISTS room_events_created ON room_events(created_at);

-- Web Push 订阅
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id          TEXT PRIMARY KEY,         -- sha256(endpoint)
  user_id     TEXT NOT NULL,
  session_id  TEXT NOT NULL,            -- 绑定登录会话：注销设备即失效
  endpoint    TEXT NOT NULL,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  topics      TEXT NOT NULL DEFAULT '["approval","task_done","mention","budget"]',
  ua          TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  last_ok_at  TEXT,
  fail_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS push_sub_user ON push_subscriptions(user_id);
```

- `seq` 分配：在 `db._lock` 内 `SELECT COALESCE(MAX(seq),0)+1`（SQLite 单写者）；多实例模式下改由 Redis `INCR room:{rid}:seq` 分配后再落库（见模块 2）。
- 保留策略：每房间保留最近 5 000 条或 7 天，后台任务按 `created_at` 清理；`task_delta` 流式增量**不入日志**，只记录任务终态，避免日志爆炸。

### 1.3 断线补拉协议（`after_seq`）

1. 所有经 `state.send()` 发出的房间事件统一带 `seq` 字段：`{"type": "post", "seq": 1842, ...}`。
2. 客户端在 `sessionStorage`/内存中维护 `cursor[rid] = 最大已应用 seq`。
3. 重连：`/ws/sessions/{rid}?after_seq=1842`。
   - 服务器若 `after_seq >= min_retained_seq - 1`：按序补发 `seq > after_seq` 且可见的事件，然后发送 `{"type":"replay_done","seq":<当前最大>}`，**不再发送完整快照**。
   - 若游标过旧（已被清理）或缺失：退回现有行为，发送 `snapshot`（快照内含 `seq` 作为新游标）。
4. HTTP 兜底：`GET /api/sessions/{rid}/events?after_seq=&limit=200` 返回 `{events, next_after_seq, has_more, reset}`，供 Service Worker 后台同步与弱网轮询使用。
5. 客户端去重：`seq <= cursor` 的事件直接丢弃；出现跳号（`seq > cursor + 1`）时暂停应用并走 HTTP 补拉，补齐后再继续。
6. 权限：补拉同样走 `permissions.py` 的房间可见性检查；`visibility = user:<uid>` 的事件只回放给该用户（沿用私有上下文隔离测试的约束）。

### 1.4 与离线发件箱对齐
- `outbox.ts` 已为每条消息生成 `client_id`；后端在 `post` 事件中回填 `client_id`，前端在补拉回放中看到相同 `client_id` 即把发件箱条目标记为 `sent` 并移除，避免“补发 + 回放”产生重复气泡。
- 后端对 `(session_id, author_id, client_id)` 做 24 小时幂等：重复提交返回原消息（HTTP 200 + `duplicate: true`）。
- 重连顺序固定为：**先补拉（after_seq）→ 再 flush 发件箱**，保证本地视图与服务器顺序一致。

### 1.5 Web Push 链路
- 后端：`POST /api/push/subscriptions`（登记）、`DELETE /api/push/subscriptions/{id}`、`GET /api/push/vapid-public-key`、`PATCH` topics。依赖 `pywebpush`（可选 extra：`pip install polylogue-backend[push]`）。
- VAPID 密钥：首次启动若配置 `POLYLOGUE_VAPID_PRIVATE_KEY` 缺失且安装了 `pywebpush`，则自动生成并写入数据目录（权限 0600）；未安装则 `vapid-public-key` 返回 `404 push_disabled`，前端隐藏开关。
- 推送内容**不含业务正文**：只含 `{title, kind, session_id, ref_id, seq}`，点击后进入应用再按 `after_seq` 拉取，避免敏感内容进入推送服务商。
- 投递：独立后台任务按用户聚合（同一用户 10 秒内合并为一条），HTTP 404/410 立即删除订阅，其余失败指数退避，`fail_count >= 5` 停用。
- 只推给**不在线**的用户（无活跃 WebSocket）——在线用户已由 `user_sockets` 实时收到。
- Service Worker（`sw.js`）新增：
  ```js
  self.addEventListener('push', (e) => {
    const d = e.data?.json() ?? {}
    e.waitUntil(self.registration.showNotification(d.title || 'Polylogue', {
      body: d.body || '', tag: `${d.kind}:${d.session_id || ''}`, data: d, icon: '/icon.svg', badge: '/icon.svg',
    }))
  })
  self.addEventListener('notificationclick', (e) => {
    e.notification.close()
    const d = e.notification.data || {}
    const url = d.session_id ? `/s/${d.session_id}?after_seq=${d.seq ?? ''}` : '/notifications'
    e.waitUntil(clients.matchAll({ type: 'window' }).then((ws) => {
      const w = ws.find((c) => 'focus' in c); return w ? (w.navigate(url), w.focus()) : clients.openWindow(url)
    }))
  })
  ```
  仍然严格不缓存 `/api/*`、`/ws/*`。

### 1.6 排期与验收
| 阶段 | 工作量 | 交付 | 验收 |
| --- | --- | --- | --- |
| 1a | 3 人日 | `room_events` 表 + `send()` 统一带 seq + HTTP 补拉接口 | 断开 30 秒期间产生 20 条事件，重连后零丢失、零重复（新增后端测试） |
| 1b | 2 人日 | WebSocket `after_seq` + 前端游标 + 发件箱 `client_id` 对齐 | 飞行模式发送 3 条 → 恢复网络，房间里每条只出现一次 |
| 1c | 3 人日 | 订阅表、VAPID、投递器、SW push 处理、“我的 › 通知”开关 | 未安装 `pywebpush` 时全部测试通过且界面隐藏开关；安装后 Android Chrome / iOS PWA 收到审批推送 |

---

## 模块 2：多实例共享在线状态与登录限速

### 2.1 目标
在 `POLYLOGUE_REDIS_URL` 存在时，多个后端实例（例如 2 个容器挂在同一 Nginx 后）共享：在线状态、登录限速、房间事件广播、用户级通知/撤权；未配置时行为与 2.1 完全一致，**不引入任何必需依赖**。

### 2.2 抽象层（新增 `backend/app/coord.py`）

```python
class Coordinator(Protocol):
    mode: Literal["memory", "redis"]
    # 在线状态
    def presence_join(self, rid: str, uid: str, conn_id: str, ttl: int = 30) -> None: ...
    def presence_leave(self, rid: str, conn_id: str) -> None: ...
    def presence(self, rid: str) -> set[str]: ...
    # 滑动窗口限速
    def hit(self, bucket: str, key: str, window_s: int, limit: int) -> tuple[bool, int]: ...  # (allowed, retry_after)
    # 跨实例广播
    def publish(self, channel: str, event: dict) -> None: ...
    def subscribe(self, handler: Callable[[str, dict], None]) -> None: ...
    # 序号
    def next_seq(self, rid: str) -> int: ...

def build_coordinator(settings) -> Coordinator:
    url = settings.redis_url
    if not url:
        return MemoryCoordinator()
    try:
        import redis.asyncio  # 可选 extra: polylogue-backend[redis]
    except ImportError:
        log.warning("POLYLOGUE_REDIS_URL 已配置但未安装 redis，降级为单机内存模式")
        return MemoryCoordinator()
    return RedisCoordinator(url)
```

- `MemoryCoordinator` 直接包装现有字典与 `LoginRateLimiter`，`publish` 即本地 `state.send()`，保证 2.1 行为逐字节不变。
- `RedisCoordinator` 在启动探活失败或运行期连续 3 次超时时**自动熔断回内存模式**并在 `/api/healthz` 中报告 `coord_mode: "memory(degraded)"`；恢复后重新订阅。

### 2.3 在线状态
- Redis 结构：`ZSET presence:{rid}`，member = `uid|conn_id`，score = 过期时间戳；WebSocket 每 10 秒（复用现有 30 秒超时循环，缩短为 10 秒心跳）`ZADD` 续期，读取时 `ZRANGEBYSCORE now +inf` 并去掉 `conn_id`。
- 实例崩溃时其连接在 30 秒内自然过期，不会出现“幽灵在线”。
- 在线变化通过 `publish("room:{rid}", {"type":"presence"})` 通知各实例重新计算并下发。

### 2.4 滑动窗口登录限速
- 保留现有渐进退避语义（`BACKOFF_SCHEDULE`），把计数存储换为 Redis：`ZSET rl:login:{account}|{ip}`，每次失败 `ZADD now`、`ZREMRANGEBYSCORE 0 now-900`、`ZCARD` 得到 15 分钟窗口内失败次数，再查退避表得到 `retry_after`；用 Lua 脚本保证原子。
- 额外加一层 IP 维度全局窗口（默认 60 秒 30 次），防止对多个账号撒网；邀请码兑换 `invite_rate_limited` 复用同一 `hit()`。
- 限速 key 中的账号名做小写 + `sha256` 处理，不在 Redis 中明文保存用户名。
- 降级：Redis 不可用时回到进程内 `LoginRateLimiter`（与当前一致，不会“失败即放行”）。

### 2.5 跨实例 WebSocket 广播
- 频道：`room:{rid}`（房间事件）、`user:{uid}`（通知、撤权、会话失效）。
- 发送路径：业务代码仍调用 `state.send(rid, event)` → 先落 `room_events`（拿到 seq）→ `coord.publish()`；每个实例的订阅协程收到后只投递给**本实例**持有的连接，并沿用 `permitted` 可见性过滤。
- 事件携带 `origin_instance`，本实例发布的事件直接本地投递、忽略回环，降低一次往返延迟。
- 撤权（踢下线、角色变更）走 `user:{uid}` 频道，保证任一实例上的旧连接 1 秒内断开。
- 有了模块 1 的 `seq`，Pub/Sub 的“至多一次”语义不再是问题：漏收的事件由客户端跳号检测触发补拉。

### 2.6 排期与验收
| 阶段 | 工作量 | 交付 | 验收 |
| --- | --- | --- | --- |
| 2a | 2 人日 | `coord.py` + MemoryCoordinator 接入（纯重构） | 现有全部后端测试通过，行为无差异 |
| 2b | 3 人日 | RedisCoordinator：presence / 限速 / pub-sub / seq；`fakeredis` 测试 | 两实例 + Redis：A 实例登录失败 5 次后 B 实例同样 429；A 实例发消息 B 实例连接即时收到 |
| 2c | 1 人日 | 熔断降级 + `/api/healthz` 报告 `coord_mode` | 运行中停掉 Redis，服务不中断，模式显示 degraded |

---

## 模块 3：合并队列批量与二分（Batched & Bisecting Merge Queue）

### 3.1 目标
把“逐个验证 + 原子发布”扩展为队列：N 个通过审阅的 worktree 合成一批，只跑一次测试；失败时二分定位肇事分支，测试次数从 N 降到约 `1 + log2 N`；仍然坚持“测过的提交 = 合入的提交”。

### 3.2 数据模型
```sql
CREATE TABLE IF NOT EXISTS merge_queue (
  id           TEXT PRIMARY KEY,
  session_id   TEXT NOT NULL,
  worktree_id  TEXT NOT NULL,
  head_sha     TEXT NOT NULL,          -- 入队时锁定，分支再变化即出队并要求重新入队
  enqueued_by  TEXT NOT NULL,
  priority     INTEGER NOT NULL DEFAULT 0,
  state        TEXT NOT NULL,          -- queued | batching | passed | failed | merged | evicted
  batch_id     TEXT,
  idem_key     TEXT NOT NULL UNIQUE,   -- sha256(session_id|worktree_id|head_sha)
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS merge_batches (
  id           TEXT PRIMARY KEY,
  session_id   TEXT NOT NULL,
  base_sha     TEXT NOT NULL,
  members      TEXT NOT NULL,          -- JSON [queue_id...]，按入队顺序
  candidate_sha TEXT,
  run_ids      TEXT NOT NULL DEFAULT '[]', -- 每轮测试的 test_runs.id（含二分子批）
  state        TEXT NOT NULL,          -- running | passed | bisecting | published | aborted
  culprits     TEXT NOT NULL DEFAULT '[]',
  receipt_ref  TEXT,
  created_at   TEXT NOT NULL
);
```

### 3.3 算法（扩展 `merge_verify.py`）
新增函数，均复用现有 `temp_worktree`、`git`、`docker_recipe_runner` 与 `test_runs` 记录：

```python
def build_batch_candidate(repo, base_sha, heads: list[str]) -> tuple[str | None, list[int]]:
    """在临时 worktree 中依次 merge --no-ff，返回候选 SHA 与发生文本冲突的下标。"""

def verify_batch(repo, db, batch, *, runner) -> dict:
    """对整批候选跑一次测试，写 test_runs（source_ref = batch:<id>）。"""

def bisect_batch(repo, db, batch, *, runner, max_rounds=None) -> list[str]:
    """失败时把成员按入队顺序对半拆分，左半在 base 上重建候选并测试；
    通过 → 左半可发布、继续二分右半；失败 → 在左半继续二分。
    单成员失败即判为肇事（culprit）。轮数上限 ceil(log2 N) + 1，超出转人工。"""
```

- **冲突前置**：`build_batch_candidate` 遇到文本冲突的成员直接标记 `failed(conflict)` 并剔除，不参与测试。
- **不稳定测试**：单成员复测通过、整批失败时，按“组合问题”上报（与 4.1 意图声明的四组合验证对接），不误伤任何一方。
- **发布**：批次通过后对**整批候选**调用现有 `publish_verified` 语义（`update-ref --stdin` 事务同时核对 base 与每个成员 head 未变；远端 `--force-with-lease`）。任何成员 head 变化 → 整批 `aborted`，未变成员自动重新入队。
- **部分发布**：二分得到的“已通过前缀”可以先发布（Google TAP 的做法），剩余成员以新的 base 重新组批。

### 3.4 并发与幂等
- 同一仓库仍由 `_publish_locks[repo]` 串行化发布；队列调度器每房间单协程，避免两批同时基于同一 base。
- 入队幂等：`idem_key` 唯一约束，重复入队返回已有条目。
- 发布幂等：回执引用 `refs/polylogue/receipts/batch-<id>`，重复调用返回 `already_merged`（沿用单个 run 的回执逻辑）。
- 多实例：发布锁升级为 Redis 锁（`SET lock:merge:{repo} <token> NX PX 120000`），锁令牌写入回执，防止过期锁被误释放；无 Redis 时保持进程锁。
- 主分支被外部推进：批次开始前 `fetch_mirror`，发布时 lease 失败即 `RecheckRequired`，整批以新 base 重新组批，不做强推。

### 3.5 Token 节省
整条流水线不经过模型；只有被判定为 culprit 的成员才把**压缩后的失败日志**（失败用例名 + 断言 + 栈顶 5 帧，去重）退回原 Agent，同一分支自动修复上限 2 次。

### 3.6 排期与验收
| 阶段 | 工作量 | 交付 | 验收 |
| --- | --- | --- | --- |
| 3a | 3 人日 | 队列表 + 入队/出队 API + 批量候选构建 | 4 个互不冲突分支一次测试全部合入，合入 SHA = 测试 SHA |
| 3b | 3 人日 | 二分定位 + 部分发布 + 失败日志压缩 | 8 个分支中植入 1 个坏提交：测试次数 ≤ 5，只有坏分支被退回 |
| 3c | 2 人日 | 并发回退、回执幂等、Redis 锁 | 发布中途推进主分支 → 返回需重新验证；重复发布返回 already_merged |

---

## 模块 4：基于租约的跨设备任务容错与 Agent 地图

### 4.1 目标
任务以**租约**下发给成员设备上的执行节点；节点心跳续约，超时未续约则回收并改派；用 fencing token 防止“掉线后又回来的旧节点”写入结果。同时为 Agent 地图提供节点能力卡与拓扑上报协议。

### 4.2 能力卡（参考 A2A Agent Card）
节点（`links` 记录扩展）在配对后和每次心跳时上报：
```json
{
  "node_id": "lnk_…",
  "owner_id": "u_…",
  "device": {"name": "林的 MacBook", "os": "darwin-arm64", "app_version": "2.2.0"},
  "agents": [
    {"agent_id": "a_…", "model": "claude-sonnet", "role": "coder", "skills": ["python","react"],
     "tools": ["git","pytest"], "max_concurrency": 2, "price_hint_cny_per_mtok": 18}
  ],
  "capacity": {"running": 1, "slots": 2, "cpu": 0.42, "mem": 0.61},
  "network": {"rtt_ms": 38}
}
```
服务器只信任其中的**自描述**字段用于展示与打分；权限一律以服务器侧 Agent 记录与能力令牌为准。

### 4.3 租约协议

Runner 第一阶段使用独立的 `wb_runners`、`wb_agent_runs` 和 `agent_run_events` 实现设备身份、租约、fencing token 和事件补拉。现有 `links` / `link_jobs` 继续服务于房间搭档联通。下述扩展是早期设计，Runner 的实现协议见 [第一阶段方案](runner/phase1-plan.md)。
```sql
-- link_jobs 扩展字段（JSON records 中追加，兼容旧记录）
lease_owner     TEXT,     -- node_id
lease_expires   TEXT,     -- ISO 时间
lease_ttl       INTEGER,  -- 默认 60 秒
fencing_token   INTEGER,  -- 每次（重新）派发 +1，单调递增
attempt         INTEGER,
checkpoint_sha  TEXT      -- 进度以 git 提交为检查点
```
- **领取**：`POST /api/rooms/{rid}/links/jobs/claim` → 原子地把一条 `queued` 任务置为 `claimed`，写入 `lease_owner`、`lease_expires = now + lease_ttl`、`fencing_token += 1`，返回令牌。
- **心跳**：节点每 `lease_ttl/3`（默认 20 秒，同时刷新现有 `seen_at`）`POST …/jobs/{id}/heartbeat {fencing_token, checkpoint_sha?}`；令牌不匹配返回 `409 lease_lost`，节点必须立即停止。
- **回收**：调度器每 5 秒扫描 `claimed AND lease_expires < now`，置回 `queued`（`attempt += 1`，保留 `checkpoint_sha`），推送 `job_requeued` 事件；超过 3 次转人工。
- **提交结果**：`POST …/jobs/{id}/complete {fencing_token, result, head_sha}`，服务器在同一事务中校验令牌 = 当前令牌，否则拒绝（防双写）。
- **接管**：新节点领取时拿到 `checkpoint_sha`，从该提交继续；结果最终仍进入模块 3 的合并队列验证，不直接写主分支。
- 多实例：领取与续约在 SQLite 单写者事务中天然原子；Redis 模式下以 `SET lease:{job} node NX PX ttl` 作为快速路径，数据库令牌仍是最终裁决。

### 4.4 拓扑状态上报与 Agent 地图
- `GET /api/agent-map?session_id=` 返回 `{nodes:[能力卡 + online + last_seen], agents:[…], leases:[{job_id, node_id, expires_in, fencing_token, attempt}], coord_mode, event_cursor}`；节点上下线、租约变化通过 `user:{uid}` / `room:{rid}` 频道推送 `topology` 事件。
- 前端 `/agent-map` 页面（2.1 已上线界面骨架）当前用 `useWorkspace()` 的 `agents` / `sessions`、Agent 池与房间联通节点推导展示；2.2 接口上线后直接替换数据源，字段向后兼容。
- 在线判定：心跳 20 秒（沿用 `links.ONLINE`）为在线，20–60 秒为“心跳延迟”（黄），超过 60 秒租约失效（灰）。

### 4.5 排期与验收
| 阶段 | 工作量 | 交付 | 验收 |
| --- | --- | --- | --- |
| 4a | 3 人日 | 租约字段 + claim/heartbeat/complete + 回收调度器 | 拔网线 60 秒后任务自动回到队列并被另一节点接管，旧节点回来后提交被 409 拒绝 |
| 4b | 2 人日 | 能力卡上报 + `/api/agent-map` | 地图显示设备节点、Agent 能力卡、租约倒计时 |
| 4c | 2 人日 | 可解释调度打分（能力匹配 × 权重 + 空闲度 × 权重 − 成本 × 权重）与“系统提方案 → 人确认” | 每次分配显示理由，未经确认不执行 |

---

## 5. 总体排期（两人，约 6 周）

| 周 | 内容 | 依赖 |
| --- | --- | --- |
| W1 | 1a 事件日志与 seq；2a 协调层纯重构 | — |
| W2 | 1b 断线补拉 + 发件箱对齐；2b Redis 协调器 | 1a |
| W3 | 3a 批量候选；4a 租约协议 | 2a |
| W4 | 3b 二分 + 部分发布；4b 能力卡与 `/api/agent-map` | 3a、4a |
| W5 | 1c Web Push；3c 并发与 Redis 锁；2c 熔断降级 | 2b |
| W6 | 4c 调度打分；全量回归、两实例压测、移动端真机验收 | 全部 |

## 6. 风险与对策
| 风险 | 对策 |
| --- | --- |
| Redis 成为新的单点 | 熔断回内存模式；限速降级时仍不放行；`seq` 由数据库兜底 |
| 事件日志膨胀 | 不记录流式增量；按条数/天数双阈值清理；游标过旧回退快照 |
| 推送泄露敏感内容 | 推送只含类型与 ID，不含正文；订阅绑定登录会话，注销即删除 |
| 二分被不稳定测试误导 | 单成员复测一次；整批失败但成员均通过 → 标记组合问题转人工 |
| 旧节点回来覆盖结果 | fencing token 单调递增，提交时事务内校验 |
| 破坏现有接口 | 所有新字段可选、新接口独立；保持 2.1 的 51 项后端测试与前端类型检查通过 |

## 7. 与小助手「小波 Polly」的关系
2.1 前端已上线小波的悬浮形象、模型选择、内置知识库问答、受控快捷操作（低风险动作：跳转、切换主题、查看通知）以及个人笔记 / 团队会议记录（显示“小波正在记录”透明提示，可导出 Markdown）。2.2 后端补齐 `/api/assistant/*`：知识库从 OpenAPI 与设置注册表自动生成、动作注册表按风险分级（中/高风险需计划卡片 + 确认 + 审计“由小助手代为执行”）、笔记服务订阅模块 1 的房间事件日志生成带出处的纪要。
