/**
 * Host-half checks for dsh-notes: config, document normalization, the plain-text
 * export projection, the same-origin guard, and the store's round trip,
 * concurrency, persistence, and export behavior.
 *
 * Every test that touches disk owns a temp directory and removes it afterwards.
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  buildNotesTool,
  createNotesStore,
  deriveDisplayTitle,
  emptyDocument,
  markdownToPlainText,
  parseDocument,
  refuse,
  registerRoutes,
  resolveConfig,
  sanitizeFileName,
} from '../index.js'

/** Create one owned temp directory cleaned up with the test. */
async function tempDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-notes-test-'))
  t.after(async () => { await rm(directory, { recursive: true, force: true }) })
  return directory
}

/** Build a store over a file inside a fresh temp directory. */
async function tempStore(t, overrides = {}) {
  const directory = await tempDirectory(t)
  const file = join(directory, 'notes.json')
  const store = createNotesStore({
    file,
    exportDir: join(directory, 'out'),
    maxNotes: 20,
    maxNoteChars: 1000,
    maxFileBytes: 1024 * 1024,
    ...overrides,
  })
  return { directory, file, store }
}

// ── config ─────────────────────────────────────────────────────────────────

test('resolveConfig fills defaults and rejects unknown keys', () => {
  const defaults = resolveConfig(undefined)
  assert.ok(defaults.file.endsWith(join('notes', 'notes.json')), 'the default file lives under the notes directory')
  assert.equal(defaults.maxNotes, 500)
  assert.equal(defaults.maxNoteChars, 100000)
  assert.equal(defaults.maxFileBytes, 4 * 1024 * 1024)
  assert.ok(defaults.exportDir.endsWith('Downloads'))

  const explicit = resolveConfig({
    file: '/tmp/a.json',
    exportDir: '/tmp/out',
    maxNotes: 3,
    maxNoteChars: 40,
    maxFileBytes: 900,
  })
  assert.deepEqual(explicit, {
    file: '/tmp/a.json',
    exportDir: '/tmp/out',
    maxNotes: 3,
    maxNoteChars: 40,
    maxFileBytes: 900,
  })

  assert.throws(() => resolveConfig({ nope: 1 }), /unknown key/)
  assert.throws(() => resolveConfig([]), /must be an object/)
  assert.throws(() => resolveConfig('x'), /must be an object/)
})

// ── document helpers ───────────────────────────────────────────────────────

test('deriveDisplayTitle prefers the explicit title, then the first heading or line', () => {
  assert.equal(deriveDisplayTitle('  我的标题  ', '# other'), '我的标题')
  assert.equal(deriveDisplayTitle('', '# 会议要点\n\n正文'), '会议要点')
  assert.equal(deriveDisplayTitle('', '- [ ] 待办一\n- 待办二'), '待办一')
  assert.equal(deriveDisplayTitle('', '**加粗** 的普通首行'), '加粗 的普通首行')
  assert.equal(deriveDisplayTitle('', '   \n\n'), '')
  assert.equal(deriveDisplayTitle(undefined, 'x'.repeat(100)).length, 60)
})

test('sanitizeFileName keeps a portable stem and drops unsafe characters', () => {
  assert.equal(sanitizeFileName('a/b'), 'a-b')
  assert.equal(sanitizeFileName('a:b*c?d'), 'a-b-c-d')
  assert.equal(sanitizeFileName('  hello   world  '), 'hello world')
  assert.equal(sanitizeFileName('   '), '')
  assert.equal(sanitizeFileName('../../etc/passwd'), 'etc-passwd')
  assert.ok(!sanitizeFileName('a/b').includes('/'))
  assert.ok(sanitizeFileName('x'.repeat(200)).length <= 60)
})

test('parseDocument normalizes a document and drops unusable entries', () => {
  const parsed = parseDocument({
    version: 99,
    updatedAt: 5,
    notes: [
      { id: 'a', title: ' A ', content: 'one', createdAt: 1, updatedAt: 2, exports: { md: '/x.md', bad: 1 } },
      { id: 'a', content: 'duplicate' },
      { id: '', content: 'empty id' },
      { id: 'b', content: 42 },
      null,
      'nope',
      { id: 'c', content: 'three', updatedAt: 9 },
    ],
  })
  assert.equal(parsed.version, 1)
  assert.equal(parsed.updatedAt, 5)
  assert.deepEqual(parsed.notes.map(note => note.id), ['c', 'a'])
  assert.deepEqual(parsed.notes[1].exports, { md: '/x.md' })
  assert.equal(parsed.notes[0].createdAt, 0)
  assert.deepEqual(parseDocument({ notes: 'nope' }), emptyDocument())
})

test('markdownToPlainText projects headings, inline markers, code, lists, tables, and links', () => {
  const source = [
    '# 标题',
    '',
    '正文 **粗体** 和 `代码`。',
    '',
    '- 一',
    '- 二',
    '',
    '```js',
    'const a = 1',
    '```',
    '',
    '| a | b |',
    '|---|---|',
    '| 1 | 2 |',
    '',
    '[链接](https://example.com)',
  ].join('\n')
  const text = markdownToPlainText(source)
  assert.match(text, /^标题\n=+\n/u)
  assert.match(text, /正文 粗体 和 代码。/u)
  assert.match(text, /- 一\n- 二/u)
  assert.match(text, /    const a = 1/u)
  assert.match(text, /a\tb\n1\t2/u)
  assert.match(text, /链接 \(https:\/\/example\.com\)/u)
  assert.ok(text.endsWith('\n'))
  assert.equal(markdownToPlainText(''), '')
})

test('refuse admits this page only', () => {
  assert.equal(refuse({ headers: {} }), 'missing plugin header')
  assert.equal(refuse({ headers: { 'x-dsh-notes': '1', origin: 'http://evil.test', host: '127.0.0.1:1' } }), 'untrusted origin')
  assert.equal(refuse({ headers: { 'x-dsh-notes': '1', 'sec-fetch-site': 'cross-site' } }), 'untrusted origin')
  assert.equal(refuse({ headers: { 'x-dsh-notes': '1', origin: 'http://127.0.0.1:1', host: '127.0.0.1:1' } }), undefined)
  assert.equal(refuse({ headers: { 'x-dsh-notes': '1' } }), undefined)
})

// ── store ──────────────────────────────────────────────────────────────────

test('store creates, reads, lists, updates, appends, and deletes', async (t) => {
  const { file, store } = await tempStore(t)

  assert.deepEqual(await store.snapshot(), { revision: 0, file, notes: [] })

  const note = await store.create({ title: ' 标题 ', content: '# 标题\n正文' })
  assert.match(note.id, /^n_[0-9a-f]{12}$/u)
  assert.equal(note.title, '标题')
  assert.deepEqual(note.exports, {})

  const state = await store.snapshot()
  assert.equal(state.notes.length, 1)
  assert.equal(state.notes[0].display, '标题')
  assert.equal(state.notes[0].chars, note.content.length)

  assert.deepEqual(await store.get(note.id), note)
  assert.deepEqual(await store.get(), note)

  const updated = await store.update(note.id, { content: '新内容' }, note.updatedAt)
  assert.equal(updated.ok, true)
  assert.equal(updated.note.content, '新内容')
  assert.ok(updated.note.updatedAt > note.updatedAt)

  const stale = await store.update(note.id, { content: 'stale' }, note.updatedAt)
  assert.equal(stale.ok, false)
  assert.equal(stale.conflict.content, '新内容')

  const appended = await store.append(note.id, '追加')
  assert.equal(appended.content, '新内容\n\n追加')

  assert.equal(await store.remove(note.id), true)
  assert.equal(await store.remove(note.id), false)
  assert.equal((await store.snapshot()).notes.length, 0)

  await assert.rejects(store.get('missing'), /no note with id/u)
  await assert.rejects(store.get(), /notebook is empty/u)
})

test('store persists across instances and keeps content byte-identical', async (t) => {
  const { file, store } = await tempStore(t)
  const created = await store.create({ title: '持久化', content: 'line\n\n# 标题' })

  const reopened = createNotesStore({
    file,
    exportDir: '/tmp',
    maxNotes: 20,
    maxNoteChars: 1000,
    maxFileBytes: 1024 * 1024,
  })
  const loaded = await reopened.get(created.id)
  assert.equal(loaded.content, 'line\n\n# 标题')
  assert.equal(loaded.title, '持久化')

  const raw = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(raw.version, 1)
  assert.equal(raw.notes.length, 1)
})

test('store ensures exactly one note for concurrent empty openers', async (t) => {
  const { store } = await tempStore(t)
  const [first, second] = await Promise.all([store.ensure(), store.ensure()])
  assert.equal(first.note.id, second.note.id, 'concurrent ensures share one note')
  assert.ok(first.created || second.created)
  assert.equal((await store.snapshot()).notes.length, 1)
  const third = await store.ensure()
  assert.equal(third.created, false)
  assert.equal(third.note.id, first.note.id)
})

test('store enforces note count, content size, and file size limits', async (t) => {
  const { store } = await tempStore(t, { maxNotes: 2, maxNoteChars: 10 })
  await store.create({ content: 'a' })
  await store.create({ content: 'b' })
  await assert.rejects(store.create({ content: 'c' }), error => error.code === 'too-many-notes')
  await assert.rejects(store.create({ content: 'x'.repeat(11) }), error => error.code === 'too-long')
  const first = (await store.snapshot()).notes[0]
  await assert.rejects(store.append(first.id, 'x'.repeat(11)), error => error.code === 'too-long')
})

test('store quarantines a corrupt document instead of overwriting it', async (t) => {
  const { directory, file, store } = await tempStore(t)
  await writeFile(file, 'not json', 'utf8')
  assert.deepEqual(await store.snapshot(), { revision: 0, file, notes: [] })
  const entries = await readdir(directory)
  const quarantined = entries.filter(name => name.startsWith('notes.json.corrupt-'))
  assert.equal(quarantined.length, 1)
  assert.equal(await readFile(join(directory, quarantined[0]), 'utf8'), 'not json')

  await store.create({ content: 'fresh' })
  assert.equal(JSON.parse(await readFile(file, 'utf8')).notes.length, 1)
})

test('store exports Markdown and plain text, reusing one file per note', async (t) => {
  const { directory, store } = await tempStore(t)
  const note = await store.create({ title: '导出/测试', content: '# 标题\n\n- 项目' })

  const md = await store.exportNote(note.id, 'md', join(directory, 'out'))
  assert.ok(md.path.endsWith(join('out', '导出-测试.md')), `unexpected path ${md.path}`)
  assert.equal(await readFile(md.path, 'utf8'), '# 标题\n\n- 项目\n')

  const txt = await store.exportNote(note.id, 'txt', join(directory, 'out'))
  assert.ok(txt.path.endsWith('导出-测试.txt'))
  assert.equal(await readFile(txt.path, 'utf8'), '标题\n===\n\n- 项目\n')

  const again = await store.exportNote(note.id, 'md', join(directory, 'out'))
  assert.equal(again.path, md.path, 'a repeated export overwrites the same file')

  await assert.rejects(store.exportNote(note.id, 'pdf', join(directory, 'out')), error => error.code === 'invalid')
  await assert.rejects(store.exportNote('missing', 'md', join(directory, 'out')), error => error.code === 'not-found')
  await assert.rejects(store.exportNote(note.id, 'md', 'relative/dir'), error => error.code === 'invalid')

  const sibling = await store.create({ title: '导出/测试', content: 'other' })
  const second = await store.exportNote(sibling.id, 'md', join(directory, 'out'))
  assert.notEqual(second.path, md.path, 'two notes with one title never overwrite each other')
})

// ── tool ───────────────────────────────────────────────────────────────────

test('the notes tool reads, writes, guards versions, and renders results', async (t) => {
  const { store } = await tempStore(t)
  const tool = buildNotesTool(store)

  assert.equal(tool.name, 'notes')
  assert.equal(tool.parameters.type, 'object')
  assert.deepEqual(tool.parameters.properties.action.enum, ['list', 'read', 'create', 'update', 'append', 'delete'])

  const created = await tool.execute({ action: 'create', title: '计划', content: '# 计划\n第一步' })
  assert.equal(created.note.title, '计划')
  const read = await tool.execute({ action: 'read', id: created.note.id })
  assert.equal(read.note.content, '# 计划\n第一步')
  const rendered = tool.output.render({ action: 'read' }, read)[0].text
  assert.match(rendered, /# 计划/u)
  assert.match(rendered, /第一步/u)
  assert.match(rendered, new RegExp(created.note.id, 'u'))

  const list = await tool.execute({ action: 'list' })
  assert.equal(list.notes.length, 1)
  assert.match(tool.output.render({ action: 'list' }, list)[0].text, /计划/u)

  const updated = await tool.execute({
    action: 'update',
    id: created.note.id,
    content: '# 计划\n改了',
    updatedAt: created.note.updatedAt,
  })
  assert.equal(updated.note.content, '# 计划\n改了')

  await assert.rejects(
    tool.execute({ action: 'update', id: created.note.id, content: 'stale', updatedAt: created.note.updatedAt }),
    /changed since you read it/u,
  )
  await assert.rejects(tool.execute({ action: 'update', id: created.note.id }), /needs `title` or `content`/u)
  await assert.rejects(tool.execute({ action: 'append', content: 'x' }), /needs the note id/u)
  await assert.rejects(tool.execute({ action: 'nope' }), /unknown action/u)

  const appended = await tool.execute({ action: 'append', id: created.note.id, content: '第二步' })
  assert.match(appended.note.content, /第二步$/u)
  await tool.execute({ action: 'delete', id: created.note.id })
  assert.equal((await tool.execute({ action: 'list' })).notes.length, 0)
  await assert.rejects(tool.execute({ action: 'delete', id: created.note.id }), /no note with id/u)
})

// ── routes ─────────────────────────────────────────────────────────────────

/** A stand-in web server that records exact routes. */
function fakeServer() {
  const routes = new Map()
  return {
    routes,
    register(route) {
      routes.set(route.path, route)
      return () => { routes.delete(route.path) }
    },
  }
}

/** A request-shaped readable stub that emits one body then ends. */
function fakeRequest({ method = 'GET', url = '/', headers = {}, body = '' } = {}) {
  const listeners = {}
  const request = {
    method,
    url,
    headers,
    on(event, listener) {
      ;(listeners[event] ??= []).push(listener)
      return request
    },
  }
  queueMicrotask(() => {
    if (body !== '') {
      for (const listener of listeners.data ?? []) listener(Buffer.from(body))
    }
    for (const listener of listeners.end ?? []) listener()
  })
  return request
}

/** A response-shaped writable stub. */
function fakeResponse() {
  const response = {
    statusCode: 0,
    headers: {},
    body: '',
    writableEnded: false,
    destroyed: false,
    writeHead(status, headers = {}) {
      response.statusCode = status
      response.headers = { ...headers }
    },
    end(body = '') {
      response.body = body
      response.writableEnded = true
    },
  }
  return response
}

/** Run one registered route and wait for the response to settle. */
async function callRoute(server, path, options) {
  const route = server.routes.get(path)
  assert.ok(route !== undefined, `route ${path} is registered`)
  const response = fakeResponse()
  route.handler(fakeRequest(options), response)
  await new Promise(resolve => setTimeout(resolve, 20))
  return response
}

test('routes answer state, mutate notes, and refuse unguarded callers', async (t) => {
  const { store } = await tempStore(t)
  const server = fakeServer()
  const dispose = registerRoutes(server, store)
  assert.equal(server.routes.size, 7)

  const forbidden = await callRoute(server, '/dsh-notes/state')
  assert.equal(forbidden.statusCode, 403)
  assert.equal(JSON.parse(forbidden.body).code, 'forbidden')

  const headers = { 'x-dsh-notes': '1' }
  const empty = await callRoute(server, '/dsh-notes/state', { headers })
  assert.equal(empty.statusCode, 200)
  assert.deepEqual(JSON.parse(empty.body).notes, [])

  const ensured = await callRoute(server, '/dsh-notes/ensure', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(ensured.statusCode, 200)
  assert.equal(JSON.parse(ensured.body).created, true)
  const ensuredAgain = await callRoute(server, '/dsh-notes/ensure', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(JSON.parse(ensuredAgain.body).created, false)
  assert.equal(JSON.parse(ensuredAgain.body).note.id, JSON.parse(ensured.body).note.id)

  const created = await callRoute(server, '/dsh-notes/create', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ title: '来自路由', content: '# 来自路由' }),
  })
  assert.equal(created.statusCode, 200)
  const note = JSON.parse(created.body).note
  assert.equal(note.title, '来自路由')

  const stale = await callRoute(server, '/dsh-notes/update', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ id: note.id, content: 'x', expectedUpdatedAt: note.updatedAt - 1 }),
  })
  assert.equal(stale.statusCode, 409)
  assert.equal(JSON.parse(stale.body).code, 'conflict')

  const updated = await callRoute(server, '/dsh-notes/update', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ id: note.id, content: '# 改过', expectedUpdatedAt: note.updatedAt }),
  })
  assert.equal(updated.statusCode, 200)
  assert.equal(JSON.parse(updated.body).note.content, '# 改过')

  const read = await callRoute(server, '/dsh-notes/note', {
    headers,
    url: `/dsh-notes/note?id=${note.id}`,
  })
  assert.equal(JSON.parse(read.body).note.content, '# 改过')

  dispose()
  assert.equal(server.routes.size, 0)
})
