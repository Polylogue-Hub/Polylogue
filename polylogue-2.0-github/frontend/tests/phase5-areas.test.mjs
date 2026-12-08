import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

// 阶段 5A：Work / Chat 分区的前端测试。
// 组件用 TS 转译后直接运行，React 换成下面这个只够跑 hooks、渲染一层、点按钮的替身，不需要浏览器。

async function load(rel, modules) {
  const code = await readFile(new URL('../src/' + rel, import.meta.url), 'utf8')
  const out = ts.transpileModule(code, {
    fileName: rel,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const exports = {}
  const require = name => {
    if (!(name in modules)) throw new Error(rel + ' imports ' + name + ' that the test did not stub')
    return modules[name]
  }
  new Function('exports', 'require', out)(exports, require)
  return exports
}

function fakeReact() {
  const slots = []
  let cursor = 0
  let pending = []
  let dirty = false
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  const React = {
    useState(init) {
      const i = cursor++
      if (!slots[i]) slots[i] = { value: typeof init === 'function' ? init() : init }
      const slot = slots[i]
      return [slot.value, next => {
        const value = typeof next === 'function' ? next(slot.value) : next
        if (!Object.is(value, slot.value)) { slot.value = value; dirty = true }
      }]
    },
    useRef(init) { const i = cursor++; if (!slots[i]) slots[i] = { current: init }; return slots[i] },
    useMemo(fn, deps) {
      const i = cursor++
      if (slots[i] && same(slots[i].deps, deps)) return slots[i].value
      slots[i] = { value: fn(), deps }
      return slots[i].value
    },
    useCallback(fn, deps) { return React.useMemo(() => fn, deps) },
    useEffect(fn, deps) {
      const i = cursor++
      const prev = slots[i]
      if (prev && same(prev.deps, deps)) return
      slots[i] = { deps, cleanup: prev?.cleanup }
      pending.push(() => { slots[i].cleanup?.(); slots[i].cleanup = fn() })
    },
  }
  React.useLayoutEffect = React.useEffect
  const element = (type, props) => ({ type, props })
  const runtime = { jsx: element, jsxs: element, Fragment: 'fragment' }
  let Component
  let props
  const view = { tree: null }
  const render = () => {
    cursor = 0
    pending = []
    view.tree = Component(props)
    const effects = pending
    pending = []
    effects.forEach(run => run())
  }
  view.mount = (C, p) => { Component = C; props = p; render(); return view.settle() }
  view.settle = async () => {
    for (let n = 0; n < 50; n++) {
      await new Promise(resolve => setTimeout(resolve, 0))
      if (!dirty) return
      dirty = false
      render()
    }
    throw new Error('component keeps re-rendering')
  }
  view.all = pred => [...walk(view.tree)].filter(pred)
  view.one = pred => {
    const found = view.all(pred)
    assert.equal(found.length, 1, 'expected exactly one match, got ' + found.length)
    return found[0]
  }
  view.button = label => view.one(n => n.type === 'button' && text(n).trim() === label)
  return { React, runtime, view }
}

function* walk(node) {
  if (node == null || typeof node === 'boolean') return
  if (Array.isArray(node)) { for (const child of node) yield* walk(child); return }
  if (typeof node !== 'object') return
  yield node
  yield* walk(node.props?.children)
}

function text(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return text(node.props?.children)
}

const key = (k, extra = {}) => ({ key: k, nativeEvent: { isComposing: false }, repeat: false, shiftKey: false, metaKey: false, ctrlKey: false, preventDefault() {}, ...extra })
const Stub = () => null
const plain = value => JSON.parse(JSON.stringify(value))

test('Chat posts use the direct flow, send no branch_id and ignore saved flows', async () => {
  const { React, runtime, view } = fakeReact()
  const posts = []
  const prefPatches = []
  const prefs = { default_agent_ids: [], session_flows: { room: 'pipe' }, session_targets: {} }
  const workspace = { prefs, updatePrefs: async patch => { prefPatches.push(patch) } }
  const user = { id: 'alice' }
  const toast = () => {}
  const { ChatComposer, chatPostInput } = await load('components/ChatComposer.tsx', {
    react: React, 'react/jsx-runtime': runtime,
    '../api': { ws: {} },
    '../api/fileKinds': { ACCEPT: '', fileBlockReason: () => null },
    '../state/session': { useSession: () => ({ user }) },
    '../state/outbox': { sendWithOutbox: async (...args) => { posts.push(args); return { status: 'sent' } } },
    '../state/toast': { useToast: () => toast },
    '../state/workspace': { useWorkspace: () => workspace },
    './Avatar': { Avatar: Stub }, './Files': { FileIcon: Stub, FileStatusBadge: Stub }, './Icon': { Icon: Stub },
  })

  assert.deepEqual(plain(chatPostInput('hi', ['m1'], [])), { content: 'hi', flow: 'direct', agent_ids: ['m1'], attachments: [] })

  const model = { agent_id: 'm1', name: '模型', state: 'active', color: '#888', owner_name: 'Host', capabilities: null }
  await view.mount(ChatComposer, {
    sessionId: 'room', agents: [model], files: [], team: true, attached: [], setAttached() {},
    relay: null, onClearRelay() {}, onSent() {},
  })
  assert.equal(view.all(n => n.props?.className === 'modes-seg').length, 0, 'no mode switch in Chat')

  const box = () => view.one(n => n.type === 'textarea')
  box().props.onChange({ target: { value: '@模' } })
  await view.settle()
  assert.deepEqual(view.all(n => n.props?.role === 'option').map(text), ['模型Host'])
  box().props.onKeyDown(key('Enter'))
  await view.settle()
  box().props.onChange({ target: { value: box().props.value + '你好' } })
  await view.settle()
  view.one(n => n.type === 'button' && String(n.props.className).includes('wc-send-btn')).props.onClick()
  await view.settle()

  assert.equal(posts.length, 1)
  const [sessionId, author, input] = posts[0]
  assert.equal(sessionId, 'room')
  assert.equal(author, 'alice')
  assert.equal(input.flow, 'direct')
  assert.ok(!('branch_id' in input), 'Chat must not send branch_id')
  assert.deepEqual(plain(input.agent_ids), ['m1'])
  assert.equal(input.content, '@模型 你好')
  assert.ok(prefPatches.every(patch => !('session_flows' in patch)), 'session_flows is not written')
  assert.equal(box().props.value, '')
})

test('Work launches strip the @name and reuse the client_id when retrying the same request', async () => {
  const { React, runtime, view } = fakeReact()
  const calls = []
  let fail = true
  const launched = []
  const toasts = []
  const toast = message => { toasts.push(message) }
  const user = { id: 'alice' }
  const runnerApi = {
    runAgent: async (room, agentId, input) => {
      calls.push({ room, agentId, ...input })
      if (fail) { fail = false; throw new Error('网络断了') }
      return { id: 'run1' }
    },
  }
  const { RunComposer, removeRunnerMention } = await load('components/RunComposer.tsx', {
    react: React, 'react/jsx-runtime': runtime,
    '../api': { runnerApi },
    '../state/session': { useSession: () => ({ user }) },
    '../state/toast': { useToast: () => toast },
    './Icon': { Icon: Stub },
  })
  assert.equal(removeRunnerMention('@规划 写方案', '规划'), '写方案')
  assert.equal(removeRunnerMention('先看 @规划', '规划'), '先看 ')
  assert.equal(removeRunnerMention('@规划师 写', '规划'), '@规划师 写')

  const mine = { id: 'ra1', name: '规划', owner_id: 'alice', online: true, runner_name: '甲的电脑', workspace_name: 'demo', remote_id: 'r' }
  const theirs = { id: 'ra2', name: '执行', owner_id: 'bob', online: true, runner_name: '乙的电脑', workspace_name: 'demo', remote_id: 'r' }
  const agents = [mine, theirs]
  await view.mount(RunComposer, {
    sessionId: 'room', runnerAgents: agents, refreshRunnerAgents: async () => agents,
    continuedRun: null, onClearContinuedRun() {}, onRun: run => launched.push(run), disabled: false,
  })
  assert.deepEqual(view.all(n => n.type === 'button' && String(n.props.className).startsWith('tchip')).map(text),
    ['@规划 · Runner · 甲的电脑'], 'only my own Runner Agents are offered')

  const box = () => view.one(n => n.type === 'textarea')
  box().props.onChange({ target: { value: '@规' } })
  await view.settle()
  assert.equal(view.all(n => n.props?.role === 'option').length, 1)
  box().props.onKeyDown(key('Enter'))
  await view.settle()
  assert.equal(box().props.value, '@规划 ')
  box().props.onChange({ target: { value: '@规划 写一份方案' } })
  await view.settle()

  const send = () => view.one(n => n.type === 'button' && String(n.props.className).includes('wc-send-btn'))
  send().props.onClick()
  await view.settle()
  assert.deepEqual(toasts, ['网络断了'])
  send().props.onClick()
  await view.settle()

  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.equal(call.room, 'room')
    assert.equal(call.agentId, 'ra1')
    assert.equal(call.prompt, '写一份方案')
    assert.equal(call.continue_from, undefined)
  }
  assert.ok(calls[0].client_id)
  assert.equal(calls[1].client_id, calls[0].client_id, 'retrying the same request reuses client_id')
  assert.deepEqual(launched.map(run => run.id), ['run1'])
  assert.equal(box().props.value, '')
})

test('unread dots follow plan D6', async () => {
  const { emptySeen, unreadArea, rememberEvent } = await load('state/unread.ts', {})
  const seen = emptySeen()
  const step = event => { const area = unreadArea(event, seen, 'alice'); rememberEvent(seen, event); return area }
  const post = (id, author) => ({ type: 'post', post: { id, author_id: author } })
  const task = (id, status) => ({ type: 'task', task: { id, status } })
  const run = (id, status, created_by = 'alice') => ({ type: 'agent_run', agent_run: { id, status, created_by } })

  assert.equal(step({ type: 'snapshot', posts: [{ id: 'p0' }], tasks: [{ id: 't0', status: 'done' }], agent_runs: [{ id: 'r0', status: 'ok' }] }), null)
  assert.equal(step(post('p0', 'bob')), null, 'already in the snapshot')
  assert.equal(step(post('p1', 'alice')), null, 'my own post')
  assert.equal(step(post('p2', 'bob')), 'chat')
  assert.equal(step(post('p2', 'bob')), null, 'same post again')
  assert.equal(step(task('t1', 'queued')), 'chat', 'new task')
  assert.equal(step(task('t1', 'queued')), null, 'status unchanged')
  assert.equal(step(task('t1', 'done')), 'chat', 'model reply arrived')
  assert.equal(step(run('r1', 'queued')), 'work', 'new run')
  assert.equal(step(run('r1', 'queued')), null)
  assert.equal(step(run('r1', 'running', 'bob')), 'work', 'anyone\'s run counts')
  assert.equal(step({ type: 'file', file: { id: 'f1' } }), null)
  assert.equal(step({ type: 'memory', memory: {} }), null)
  assert.equal(step({ type: 'snapshot', posts: [], tasks: [{ id: 't2', status: 'running' }], agent_runs: [{ id: 'r1', status: 'ok' }] }), null, 'reconnect snapshot')
  assert.equal(step(run('r1', 'ok')), null, 'snapshot already had this status')
  assert.equal(step(task('t2', 'running')), null)
})

test('N4: opening the Runner Agent form fetches devices again and picks the first one', async () => {
  const { React, runtime, view } = fakeReact()
  let devices = []
  let fetches = 0
  let gate = null
  const device = (id, name) => ({ id, name, online: true, revoked_at: null,
    workspaces: [{ id: 'ws_' + id, name: 'demo' }], drivers: [{ name: 'codex' }] })
  const runnerApi = {
    devices: () => { fetches++; return gate ? gate.promise : Promise.resolve(plain(devices)) },
  }
  const { RunnerAgents } = await load('components/RunnerAgents.tsx', {
    react: React, 'react/jsx-runtime': runtime, '../api': { runnerApi },
  })
  await view.mount(RunnerAgents, { roomId: 'room', userId: 'alice', agents: [], models: [], refresh: async () => [] })
  const selects = () => view.all(n => n.type === 'select')

  // 没有设备时打开「新建」，表单开着时登记第一台设备
  view.button('新建').props.onClick()
  await view.settle()
  assert.equal(fetches, 1)
  assert.equal(selects()[0].props.value, '')
  devices.push(device('d1', '甲的电脑'))
  view.button('取消').props.onClick()
  await view.settle()

  // 关掉再点「新建」：重新取设备，第一台自动选中，工作区和 Driver 跟着填
  view.button('新建').props.onClick()
  await view.settle()
  assert.equal(fetches, 2)
  assert.equal(selects()[0].props.value, 'd1')
  assert.equal(selects()[1].props.value, 'ws_d1')
  assert.equal(selects()[2].props.value, 'codex')
  assert.ok(view.all(n => n.type === 'option').some(option => text(option) === '甲的电脑'))
  view.button('取消').props.onClick()
  await view.settle()

  // 列表没到之前显示加载中、不能保存；取失败时给出错误，不清空已填内容
  let reject
  gate = { promise: new Promise((_, no) => { reject = no }) }
  view.button('新建').props.onClick()
  await view.settle()
  assert.equal(fetches, 3)
  assert.equal(selects()[0].props.disabled, true)
  assert.equal(text(selects()[0].props.children[0]), '加载中…')
  assert.equal(view.button('保存').props.disabled, true)
  const name = () => view.all(n => n.type === 'input')[0]
  name().props.onChange({ target: { value: '规划' } })
  await view.settle()
  reject(new Error('网络断了'))
  await view.settle()
  assert.ok(view.all(n => n.props?.role === 'alert').some(n => text(n).includes('读取设备失败：网络断了')))
  assert.equal(name().props.value, '规划')
  assert.equal(view.button('保存').props.disabled, false)
})
