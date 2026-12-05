import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

test('worker preserves other applications caches and bypasses API and WebSocket routes', async () => {
  const handlers = {}
  const deleted = []
  const origin = 'https://polylogue.test'
  const self = { location: { origin }, clients: { claim() {} }, addEventListener(name, handler) { handlers[name] = handler } }
  const caches = {
    keys: async () => ['unrelated-cache', 'polylogue-shell-v1', 'polylogue-shell-v2'],
    delete: async key => deleted.push(key),
  }
  const code = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8')
  vm.runInNewContext(code, { URL, self, caches })
  let pending
  handlers.activate({ waitUntil(p) { pending = p } })
  await pending
  assert.deepEqual(deleted, ['polylogue-shell-v1'])
  for (const path of ['/api/auth/me', '/ws/user']) {
    handlers.fetch({ request: { method: 'GET', url: origin + path }, respondWith() { assert.fail('dynamic route intercepted') } })
  }
})

test('outbox sends only the current account entries once during overlapping flushes', async () => {
  const code = await readFile(new URL('../src/state/outbox.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const calls = []
  const storage = new Map()
  const navigator = { onLine: false }
  const exports = {}
  vm.runInNewContext(compiled.outputText, {
    exports, navigator, setTimeout() {},
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    require: name => name === 'react' ? {} : { ws: { async post(_, body) { calls.push(body) } } },
  })
  for (const [author, id] of [['alice', 'a'], ['bob', 'b'], ['alice', 'c']]) {
    await exports.sendWithOutbox('room', author, { client_id: id })
  }
  navigator.onLine = true
  await Promise.all([exports.flushSessionOutbox('room', 'alice'), exports.flushSessionOutbox('room', 'alice')])
  assert.deepEqual(calls.map(row => row.client_id), ['a', 'c'])
  assert.ok(calls.every(row => row.expected_author_id === 'alice'))
})
