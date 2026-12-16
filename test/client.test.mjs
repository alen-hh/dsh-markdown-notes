/**
 * Client-half checks for dsh-notes.
 *
 * The bundle is a classic script that registers a factory on the page's module
 * loader. These tests evaluate it against a stub `window`, a fake React, and a
 * handful of fake Client services, then exercise the pure helpers through the
 * environment-gated `__test__` surface. Nothing here mounts React or touches a
 * real DOM.
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

/** The React surface the bundle destructures at factory scope. */
const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => undefined,
  useMemo: factory => factory(),
  useRef: value => ({ current: value }),
  Component: class {
    constructor(props) {
      this.props = props
      this.state = {}
    }

    setState() {}
  },
}

/** The portal surface the bundle destructures at factory scope. */
const fakeReactDom = {
  createPortal: (element) => element,
}

/** Load the shipped bundle and return its factory. */
async function loadFactory() {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let entry
  const window = { __ModuleLoader__: { load: (loaded) => { entry = loaded } } }
  // eslint-disable-next-line no-new-func
  new Function('window', source)(window)
  assert.equal(entry.id, 'dsh-markdown-notes', 'the bundle registers the package id')
  assert.equal(typeof entry.factory, 'function')
  return entry.factory
}

/** Install the minimal document used by the stylesheet effect. */
function installDocument() {
  const created = []
  globalThis.document = {
    head: { appendChild: element => { created.push(element) } },
    createElement: () => ({
      setAttribute() {},
      textContent: '',
      remove() {},
    }),
  }
  return created
}

/** A fake Client root context that records every registration. */
function makeHarness() {
  const state = {
    registrations: [],
    tabTypes: [],
    commands: [],
    shortcuts: [],
    locales: [],
    effects: [],
    opened: [],
  }
  const sidebar = {
    openTab: kind => { state.opened.push(kind) },
    commandTarget: () => ({ sessionId: 's1' }),
  }
  const ctx = {
    locale: {
      bind: () => (key, params) => (params === undefined ? key : `${key}${JSON.stringify(params)}`),
      register: (ns, dicts) => {
        state.locales.push({ ns, dicts })
        return () => {}
      },
    },
    slots: {
      inject: (key, callback) => {
        const dispose = callback()
        return () => { if (typeof dispose === 'function') dispose() }
      },
      register: (options, component) => {
        state.registrations.push({ options, component })
        return () => {}
      },
    },
    sidebarRightTabs: {
      register: (definition) => {
        state.tabTypes.push(definition)
        return () => {}
      },
    },
    sidebarRight: sidebar,
    commandUi: {
      register: (contribution) => {
        state.commands.push(contribution)
        return () => {}
      },
    },
    shortcuts: {
      register: (shortcut) => {
        state.shortcuts.push(shortcut)
        return () => {}
      },
    },
    get: name => (name === 'sidebarRight' ? sidebar : undefined),
    inject: (deps, callback) => {
      const dispose = callback(ctx)
      return () => { if (typeof dispose === 'function') dispose() }
    },
    effect: (callback, label) => {
      const dispose = callback()
      state.effects.push({ label, dispose })
      return () => { if (typeof dispose === 'function') dispose() }
    },
  }
  return { ctx, state }
}

/** Load the bundle, enable its test surface, and mount it once. */
async function mount() {
  installDocument()
  const factory = await loadFactory()
  globalThis.__DSH_NOTES_TEST__ = true
  let plugin
  try {
    plugin = factory((name) => {
      if (name === 'react') return fakeReact
      if (name === 'react-dom') return fakeReactDom
      throw new Error(`unexpected module request: ${name}`)
    })
  } finally {
    delete globalThis.__DSH_NOTES_TEST__
  }
  assert.ok(plugin.__test__, 'the test surface exists')
  const harness = makeHarness()
  plugin.apply(harness.ctx)
  return { plugin, harness }
}

test('the client declares its services and registers every entry point', async () => {
  const { plugin, harness } = await mount()
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'commandUi'])

  assert.equal(harness.state.tabTypes.length, 1)
  const tab = harness.state.tabTypes[0]
  assert.equal(tab.id, 'dsh-notes')
  assert.equal(tab.kind, 'notes')
  assert.equal(tab.keepMounted, true)
  assert.equal(typeof tab.title, 'function')
  assert.equal(tab.guide.length, 1)
  assert.equal(tab.guide[0].id, 'notes')

  const body = harness.state.registrations.find(entry => entry.options.name === 'sidebar.right.pane.tab')
  assert.ok(body !== undefined, 'the tab body registers into the keyed seat')
  assert.equal(body.options.key, 'dsh-notes')

  const composer = harness.state.registrations.find(entry => entry.options.name === 'conversation.input.left')
  assert.equal(composer, undefined, 'the composer row carries no notes button')

  assert.equal(harness.state.commands.length, 1)
  assert.equal(harness.state.commands[0].name, 'notes')
  assert.equal(harness.state.commands[0].ui.kind, 'action')
  harness.state.commands[0].ui.run({})
  assert.deepEqual(harness.state.opened, ['notes'], 'the command opens the tab')

  assert.equal(harness.state.shortcuts.length, 1)
  const shortcut = harness.state.shortcuts[0]
  assert.equal(shortcut.id, 'notes.open')
  const handled = shortcut.resolve({ target: null })
  assert.equal(handled.status, 'handled')
  handled.run()
  assert.deepEqual(harness.state.opened, ['notes', 'notes'], 'the shortcut opens the tab')

  assert.equal(harness.state.locales.length, 1)
  assert.equal(harness.state.locales[0].ns, 'notesPanel')
  for (const locale of ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']) {
    assert.ok(harness.state.locales[0].dicts[locale] !== undefined, `dictionary ${locale} is registered`)
  }
  const zhKeys = Object.keys(harness.state.locales[0].dicts.zh).sort()
  const enKeys = Object.keys(harness.state.locales[0].dicts.en).sort()
  assert.deepEqual(zhKeys, enKeys, 'zh and en have identical key sets')
})

test('every bare state setter is declared by a useState hook', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const declared = new Set(
    [...source.matchAll(/const\s*\[\s*[\w$]+\s*,\s*(set[A-Z][\w$]*)\s*\]\s*=\s*useState\(/gu)]
      .map(match => match[1]),
  )
  const used = new Set([...source.matchAll(/(?<![.\w$])(set[A-Z][\w$]*)/gu)].map(match => match[1]))
  assert.ok(used.size > 10, 'the check finds the state setters')
  for (const name of used) {
    assert.ok(declared.has(name), `${name} is declared by a useState hook`)
  }
})

test('every literal translate key exists in both dictionaries', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const used = new Set([...source.matchAll(/\bt\('([^']+)'/gu)].map(match => match[1]))
  assert.ok(used.size > 40, 'the check finds the copy keys')
  const factory = await loadFactory()
  globalThis.__DSH_NOTES_TEST__ = true
  let plugin
  try {
    plugin = factory(name => {
      if (name === 'react') return fakeReact
      if (name === 'react-dom') return fakeReactDom
      throw new Error(`unexpected module request: ${name}`)
    })
  } finally {
    delete globalThis.__DSH_NOTES_TEST__
  }
  for (const locale of ['zh', 'en']) {
    const dictionary = plugin.__test__.dictionaries[locale]
    for (const key of used) {
      assert.ok(dictionary[key] !== undefined, `${locale} has ${key}`)
    }
  }
})

test('the stylesheet carries no literal colors', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b/iu, 'no hex colors')
  assert.doesNotMatch(source, /\b(?:rgb|hsl)a?\(/iu, 'no rgb/hsl literals')
})

test('parseInline handles emphasis, code, links, images, escapes, and breaks', async () => {
  const { plugin } = await mount()
  const { parseInline } = plugin.__test__

  const nodes = parseInline('**a** *b* `c` ~~d~~ [e](https://x.y) ![f](https://x.y/i.png) \\*g')
  assert.deepEqual(nodes[0], { type: 'strong', children: [{ type: 'text', text: 'a' }] })
  assert.deepEqual(nodes[1].type, 'text')
  assert.deepEqual(nodes[2], { type: 'em', children: [{ type: 'text', text: 'b' }] })
  assert.deepEqual(nodes[4], { type: 'code', text: 'c' })
  assert.deepEqual(nodes[6], { type: 'del', children: [{ type: 'text', text: 'd' }] })
  assert.equal(nodes[8].type, 'link')
  assert.equal(nodes[8].href, 'https://x.y')
  assert.equal(nodes[10].type, 'image')
  assert.equal(nodes[10].src, 'https://x.y/i.png')
  const tail = nodes[nodes.length - 1]
  assert.deepEqual(tail, { type: 'text', text: ' *g' }, 'an escaped marker stays literal')
  assert.deepEqual(parseInline('snake_case_word'), [{ type: 'text', text: 'snake_case_word' }])

  const hard = parseInline('a  \nb')
  assert.ok(hard.some(node => node.type === 'break'))

  assert.deepEqual(parseInline('***text***'), [{
    type: 'strong',
    children: [{ type: 'em', children: [{ type: 'text', text: 'text' }] }],
  }])
})

test('parseMarkdown builds headings, paragraphs, code, quotes, lists, tables, and rules', async () => {
  const { plugin } = await mount()
  const { parseMarkdown } = plugin.__test__

  const source = [
    '# 标题',
    '',
    '正文 **粗** 和 `code`',
    '',
    '- 一',
    '  - 嵌套',
    '- [x] 完成',
    '',
    '1. 有序',
    '2. 第二',
    '',
    '> 引用',
    '',
    '```js',
    'const a = 1',
    '```',
    '',
    '| a | b |',
    '|:--|--:|',
    '| 1 | 2 |',
    '',
    '---',
  ].join('\n')
  const blocks = parseMarkdown(source)
  assert.equal(blocks[0].type, 'heading')
  assert.equal(blocks[0].level, 1)
  assert.equal(blocks[1].type, 'paragraph')
  assert.ok(blocks[1].inline.some(node => node.type === 'strong'))
  assert.ok(blocks[1].inline.some(node => node.type === 'code'))

  const list = blocks.find(block => block.type === 'list' && block.ordered === false)
  assert.ok(list !== undefined)
  assert.equal(list.items.length, 2)
  assert.equal(list.items[0].blocks[0].type, 'paragraph')
  assert.equal(list.items[0].blocks[1].type, 'list', 'a nested list parses inside its item')
  assert.equal(list.items[1].task, true)

  const ordered = blocks.find(block => block.type === 'list' && block.ordered === true)
  assert.ok(ordered !== undefined)
  assert.equal(ordered.items.length, 2)

  const quote = blocks.find(block => block.type === 'quote')
  assert.ok(quote !== undefined)
  assert.equal(quote.blocks[0].type, 'paragraph')

  const code = blocks.find(block => block.type === 'code')
  assert.ok(code !== undefined)
  assert.equal(code.lang, 'js')
  assert.equal(code.text, 'const a = 1')

  const table = blocks.find(block => block.type === 'table')
  assert.ok(table !== undefined)
  assert.deepEqual(table.align, ['start', 'end'])
  assert.equal(table.rows.length, 1)
  assert.ok(blocks.some(block => block.type === 'hr'))
})

test('parseMarkdown keeps unterminated fences and empty input harmless', async () => {
  const { plugin } = await mount()
  const { parseMarkdown } = plugin.__test__
  assert.deepEqual(parseMarkdown(''), [])
  assert.deepEqual(parseMarkdown('   '), [])
  const blocks = parseMarkdown('```\nunclosed')
  assert.equal(blocks[0].type, 'code')
  assert.equal(blocks[0].text, 'unclosed')
  const paragraph = parseMarkdown('plain text')
  assert.equal(paragraph[0].type, 'paragraph')

  // A closing hash run needs whitespace before it, so `C#` keeps its hash.
  assert.deepEqual(parseMarkdown('# C#')[0].inline, [{ type: 'text', text: 'C#' }])
  assert.deepEqual(parseMarkdown('## 标题 ##')[0].inline, [{ type: 'text', text: '标题' }])
})

test('safeHref admits only http, https, and mailto targets', async () => {
  const { plugin } = await mount()
  const { safeHref } = plugin.__test__
  assert.equal(safeHref('https://example.com'), 'https://example.com')
  assert.equal(safeHref('mailto:a@b.c'), 'mailto:a@b.c')
  assert.equal(safeHref('javascript:alert(1)'), null)
  assert.equal(safeHref('/local/path'), null)
  assert.equal(safeHref(''), null)
})

test('pickQuoteText prefers the editor selection, then the preview, then the whole note', async () => {
  const { plugin } = await mount()
  const { pickQuoteText, MAX_QUOTE_CHARS } = plugin.__test__
  assert.deepEqual(pickQuoteText({ editorText: 'a', previewText: 'b', content: 'abc', limit: 10 }), { text: 'a', source: 'selection' })
  assert.deepEqual(pickQuoteText({ editorText: '  ', previewText: 'b', content: 'abc', limit: 10 }), { text: 'b', source: 'selection' })
  assert.deepEqual(pickQuoteText({ editorText: '', previewText: '', content: 'abc', limit: 10 }), { text: 'abc', source: 'whole' })
  assert.deepEqual(pickQuoteText({ editorText: '', previewText: '', content: '   ', limit: 10 }), { error: 'empty' })
  assert.deepEqual(pickQuoteText({ editorText: '', previewText: '', content: 'x'.repeat(11), limit: 10 }), { error: 'limit' })
  assert.equal(MAX_QUOTE_CHARS, 20000)
})

test('layout helpers pick the split axis and normalize the view', async () => {
  const { plugin } = await mount()
  const { splitDirection, normalizeView, displayTitleOf, relativeTime, quotePreview } = plugin.__test__
  assert.equal(splitDirection(0), 'row')
  assert.equal(splitDirection(800), 'row')
  assert.equal(splitDirection(400), 'column')
  assert.equal(normalizeView('preview'), 'preview')
  assert.equal(normalizeView('nope'), 'split')
  assert.equal(displayTitleOf(' 我的 ', '# x'), '我的')
  assert.equal(displayTitleOf('', '# 标题\n正文'), '标题')
  assert.equal(displayTitleOf('', '- [ ] 待办'), '待办')
  assert.equal(displayTitleOf('', ' \n '), '')
  assert.equal(relativeTime(Date.now() - 30_000, key => key), 'time.justNow')
  assert.match(relativeTime(Date.now() - 5 * 60_000, key => key), /time\.minutes/u)
  assert.equal(quotePreview('a\n\nb'), 'a b')
  assert.ok(quotePreview('x'.repeat(400)).length <= 281)
})
