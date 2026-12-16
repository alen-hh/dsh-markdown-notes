/**
 * dsh-notes — Client half.
 *
 * One Markdown notebook in the right Sidebar. The panel registers as a page
 * type through the public tab registry, renders its body in the keyed
 * `sidebar.right.pane.tab` seat, and reaches the Host notebook through the
 * plugin's same-origin route. Two more seats put the notebook one click away:
 * a slash command and a shortcut; the guide entry makes it discoverable from
 * the Sidebar's add control.
 *
 * The renderer is a self-contained Markdown subset returning React elements —
 * never HTML — so the panel needs no third-party package and cannot inject
 * markup. Quote insertion and the two menus stay inside the panel; nothing here
 * writes outside its own subtree except the one stylesheet owned by `apply`.
 *
 * @module dsh-notes/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-markdown-notes',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React

    /** Dictionary namespace owned by this plugin. */
    const NS = 'notesPanel'
    /** Tab-system identity: the definition id and the body's keyed seat. */
    const TAB_ID = 'dsh-notes'
    /** Page kind opened by the command and the shortcut. */
    const TAB_KIND = 'notes'
    /** Same-origin Host route prefix. */
    const ROUTE = '/dsh-notes'
    /** Guard header every Host request must carry. */
    const GUARD = { 'x-dsh-notes': '1' }
    /** JSON headers for mutation requests. */
    const JSON_HEADERS = { 'content-type': 'application/json' }
    /** Browser storage keys, one prefix so a future reset can find them all. */
    const STORAGE = 'dsh-notes:v1:'
    /** How often the panel asks the Host for changes while visible. */
    const POLL_MS = 3000
    /** Autosave delay after the last edit. */
    const SAVE_DEBOUNCE_MS = 600
    /** Preview re-parse delay after the last edit. */
    const PREVIEW_DEBOUNCE_MS = 120
    /** Whole-note quoting limit; longer notes must be quoted by selection. */
    const MAX_QUOTE_CHARS = 20000
    /** Characters of a note shown in the composer's quote summary. */
    const QUOTE_PREVIEW_CHARS = 280
    /** View modes, in toggle order. */
    const VIEWS = ['edit', 'split', 'preview']
    /** Below this panel width the split stacks vertically. */
    const SPLIT_ROW_MIN_WIDTH = 520
    /** Notice lifetime. */
    const NOTICE_MS = 4000
    /** Characters Markdown may escape. */
    const ESCAPABLE = '[\\\\`*_[\\]{}()#+\\-.!>~|]'
    /** Escape test used by the inline scanner. */
    const ESCAPABLE_RE = new RegExp(ESCAPABLE, 'u')

    // ── copy ────────────────────────────────────────────────────────────────

    const zh = {
      'tab.title': '笔记',
      'guide.title': '笔记',
      'guide.description': '记 Markdown，一键引用到对话',
      'command.title': '笔记',
      'command.description': '打开右侧栏笔记，边写边引用',
      'shortcut.open': '打开笔记',
      'shortcut.noSession': '先打开一个对话',
      'toolbar.list': '笔记列表',
      'toolbar.quote': '引用到对话',
      'toolbar.save': '保存为 Markdown',
      'toolbar.more': '更多操作',
      'toolbar.titlePlaceholder': '标题（可选）',
      'view.label': '视图',
      'view.edit': '编辑',
      'view.split': '分屏',
      'view.preview': '预览',
      'menu.saveMd': '保存为 Markdown（.md）',
      'menu.saveTxt': '保存为纯文本（.txt）',
      'menu.changeFolder': '更改保存文件夹…',
      'menu.agent': '让 Harness 编辑',
      'menu.folder': '保存位置：{path}',
      'menu.defaultFolder': '~/Downloads',
      'status.saved': '已保存',
      'status.saving': '保存中…',
      'status.dirty': '未保存',
      'status.error': '保存失败',
      'status.chars': '{count} 字',
      'editor.placeholder': '支持 Markdown 语法。',
      'editor.label': 'Markdown 源码',
      'preview.empty': '预览会显示在这里',
      'notice.quoted': '已引用到输入框',
      'notice.quoteEmpty': '笔记为空，先写点内容',
      'notice.quoteTooLong': '内容超过 {limit} 字，请先选中要引用的部分',
      'notice.quoteFailed': '输入框暂时不接受引用',
      'notice.exported': '已保存到 {path}',
      'notice.exportFailed': '保存失败：{message}',
      'notice.folderSet': '保存位置已设为 {path}',
      'notice.folderUnavailable': '这个版本不支持选择文件夹',
      'notice.agentInserted': '已插入到输入框，补上要求再发送',
      'notice.agentUnavailable': '输入框暂时不可用',
      'notice.createFailed': '新建笔记失败：{message}',
      'notice.loadFailed': '载入笔记失败：{message}',
      'notice.saveFailed': '保存失败，请重试',
      'notice.deleteFailed': '删除失败：{message}',
      'notice.synced': '已同步到最新',
      'banner.conflict': '这篇笔记刚刚被修改过',
      'banner.conflictDetail': '可能来自 Harness 或另一个窗口。载入最新会放弃你未保存的改动。',
      'banner.loadRemote': '载入最新',
      'banner.overwrite': '保留我的并覆盖',
      'banner.update': '有新的改动',
      'banner.updateDetail': '这篇笔记在别处更新了。',
      'banner.reload': '载入最新',
      'banner.deleted': '这篇笔记已被删除',
      'banner.deletedDetail': '选择另一篇笔记，或新建一篇。',
      'banner.newNote': '新建笔记',
      'banner.saveAs': '另存为新笔记',
      'banner.service': '笔记服务未就绪',
      'banner.serviceDetail': '当前页面无法连接本机笔记服务；请确认插件已启用后重试。',
      'banner.retry': '重试',
      'empty.title': '还没有笔记',
      'empty.hint': '点「新建笔记」写第一篇 Markdown 笔记',
      'empty.new': '新建笔记',
      'modal.title': '笔记',
      'modal.new': '新建笔记',
      'modal.close': '关闭',
      'modal.empty': '还没有笔记',
      'modal.emptyHint': '点「新建笔记」写第一篇 Markdown 笔记',
      'modal.current': '当前笔记',
      'modal.delete': '删除「{title}」',
      'modal.confirmDelete': '确认删除',
      'modal.deleteHint': '再次点击删除这篇笔记',
      'untitled': '无标题笔记',
      'quote.source': '笔记',
      'quote.whole': '整篇 · {count} 字',
      'quote.selection': '选中 · {count} 字',
      'agent.prompt': '请用 notes 工具查看并修改我的笔记「{title}」（id：{id}）。',
      loading: '正在载入笔记…',
      'error.title': '载入失败',
      'error.retry': '重试',
      'time.justNow': '刚刚',
      'time.minutes': '{count} 分钟前',
      'time.hours': '{count} 小时前',
    }

    const en = {
      'tab.title': 'Notes',
      'guide.title': 'Notes',
      'guide.description': 'Markdown notes, one click into the chat',
      'command.title': 'Notes',
      'command.description': 'Open the Sidebar notebook and quote from it',
      'shortcut.open': 'Open notes',
      'shortcut.noSession': 'Open a chat first',
      'toolbar.list': 'Note list',
      'toolbar.quote': 'Quote into chat',
      'toolbar.save': 'Save as Markdown',
      'toolbar.more': 'More actions',
      'toolbar.titlePlaceholder': 'Title (optional)',
      'view.label': 'View',
      'view.edit': 'Edit',
      'view.split': 'Split',
      'view.preview': 'Preview',
      'menu.saveMd': 'Save as Markdown (.md)',
      'menu.saveTxt': 'Save as plain text (.txt)',
      'menu.changeFolder': 'Change save folder…',
      'menu.agent': 'Ask Harness to edit',
      'menu.folder': 'Save to: {path}',
      'menu.defaultFolder': '~/Downloads',
      'status.saved': 'Saved',
      'status.saving': 'Saving…',
      'status.dirty': 'Unsaved',
      'status.error': 'Save failed',
      'status.chars': '{count} chars',
      'editor.placeholder': 'Markdown supported.',
      'editor.label': 'Markdown source',
      'preview.empty': 'The preview appears here',
      'notice.quoted': 'Quoted into the composer',
      'notice.quoteEmpty': 'The note is empty; write something first',
      'notice.quoteTooLong': 'Longer than {limit} characters; select the part to quote',
      'notice.quoteFailed': 'The composer cannot take a quote right now',
      'notice.exported': 'Saved to {path}',
      'notice.exportFailed': 'Save failed: {message}',
      'notice.folderSet': 'Save folder set to {path}',
      'notice.folderUnavailable': 'This version has no folder picker',
      'notice.agentInserted': 'Inserted into the composer; add your request and send',
      'notice.agentUnavailable': 'The composer is unavailable',
      'notice.createFailed': 'Could not create the note: {message}',
      'notice.loadFailed': 'Could not load the note: {message}',
      'notice.saveFailed': 'Save failed; try again',
      'notice.deleteFailed': 'Delete failed: {message}',
      'notice.synced': 'Synced to the latest version',
      'banner.conflict': 'This note was just changed',
      'banner.conflictDetail': 'Possibly by Harness or another window. Loading the latest discards your unsaved changes.',
      'banner.loadRemote': 'Load latest',
      'banner.overwrite': 'Keep mine and overwrite',
      'banner.update': 'New changes',
      'banner.updateDetail': 'This note was updated elsewhere.',
      'banner.reload': 'Load latest',
      'banner.deleted': 'This note was deleted',
      'banner.deletedDetail': 'Pick another note or create one.',
      'banner.newNote': 'New note',
      'banner.saveAs': 'Save as new note',
      'banner.service': 'Notes service unavailable',
      'banner.serviceDetail': 'This page cannot reach the local notes service. Confirm the plugin is enabled and retry.',
      'banner.retry': 'Retry',
      'empty.title': 'No notes yet',
      'empty.hint': 'Select New note to write your first Markdown note',
      'empty.new': 'New note',
      'modal.title': 'Notes',
      'modal.new': 'New note',
      'modal.close': 'Close',
      'modal.empty': 'No notes yet',
      'modal.emptyHint': 'Select New note to write your first Markdown note',
      'modal.current': 'Current note',
      'modal.delete': 'Delete "{title}"',
      'modal.confirmDelete': 'Confirm delete',
      'modal.deleteHint': 'Click again to delete this note',
      'untitled': 'Untitled note',
      'quote.source': 'Note',
      'quote.whole': 'Whole note · {count} chars',
      'quote.selection': 'Selection · {count} chars',
      'agent.prompt': 'Use the notes tool to read and edit my note "{title}" (id: {id}).',
      loading: 'Loading notes…',
      'error.title': 'Could not load',
      'error.retry': 'Retry',
      'time.justNow': 'just now',
      'time.minutes': '{count} min ago',
      'time.hours': '{count} h ago',
    }

    /** Every shipped locale id gets a dictionary; only en and zh are translated. */
    const dictionaries = { zh, en, ja: en, es: en, fr: en, de: en, ru: en, pt: en }

    // ── pure helpers ────────────────────────────────────────────────────────

    /**
     * One-shot request to focus the notebook editor.
     *
     * The panel body may mount after an entry point asked for it, so an
     * unconsumed request is kept; an already-mounted body is reached through
     * the listener set.
     */
    const editorFocus = {
      pending: false,
      listeners: new Set(),
      /** Ask the mounted (or soon to mount) body for editor focus. */
      request() {
        this.pending = true
        for (const listener of [...this.listeners]) listener()
      },
      /**
       * Take the pending request.
       * @returns whether a focus request was waiting.
       */
      consume() {
        const pending = this.pending
        this.pending = false
        return pending
      },
    }

    /**
     * Read the last selected note id.
     * @returns the id, or undefined.
     */
    function readSelected() {
      try {
        const value = window.localStorage.getItem(`${STORAGE}selected`)
        return typeof value === 'string' && value !== '' ? value : undefined
      } catch {
        return undefined
      }
    }

    /**
     * Persist the selected note id.
     * @param id - note id.
     */
    function writeSelected(id) {
      try {
        window.localStorage.setItem(`${STORAGE}selected`, id)
      } catch {
        // Preferences are best effort.
      }
    }

    /**
     * Read the preferred export folder.
     * @returns the absolute path, or undefined.
     */
    function readFolder() {
      try {
        const value = window.localStorage.getItem(`${STORAGE}folder`)
        return typeof value === 'string' && value !== '' ? value : undefined
      } catch {
        return undefined
      }
    }

    /**
     * Persist the preferred export folder.
     * @param path - absolute directory path.
     */
    function writeFolder(path) {
      try {
        window.localStorage.setItem(`${STORAGE}folder`, path)
      } catch {
        // Preferences are best effort.
      }
    }

    /**
     * Decide the split axis for the measured panel width.
     * @param width - measured content width in CSS pixels.
     * @returns `row` when wide enough, otherwise `column`.
     */
    function splitDirection(width) {
      return width > 0 && width < SPLIT_ROW_MIN_WIDTH ? 'column' : 'row'
    }

    /**
     * Normalize one requested view.
     * @param value - candidate.
     * @returns a valid view.
     */
    function normalizeView(value) {
      return VIEWS.includes(value) ? value : 'split'
    }

    /**
     * Derive the same display title the Host derives, for local echo only.
     * @param title - explicit title.
     * @param content - Markdown content.
     * @returns the display title, or an empty string.
     */
    function displayTitleOf(title, content) {
      const explicit = typeof title === 'string' ? title.trim() : ''
      if (explicit !== '') return explicit
      for (const line of String(content ?? '').split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '') continue
        const heading = /^#{1,6}\s+(.+)$/u.exec(trimmed)
        const text = (heading === null ? trimmed : heading[1])
          .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
          .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
          .replace(/`([^`]*)`/gu, '$1')
          .replace(/[*_~]+/gu, '')
          .replace(/^[-+*]\s+/u, '')
          .replace(/^\[[ xX]\]\s+/u, '')
          .replace(/^\d+[.)]\s+/u, '')
          .trim()
        if (text !== '') return text.slice(0, 60)
      }
      return ''
    }

    /**
     * Format a coarse relative time for the note list.
     * @param value - milliseconds since the epoch.
     * @param t - translate function.
     * @returns the localized label.
     */
    function relativeTime(value, t) {
      const delta = Math.max(0, Date.now() - value)
      if (delta < 60_000) return t('time.justNow')
      if (delta < 3_600_000) return t('time.minutes', { count: Math.floor(delta / 60_000) })
      if (delta < 86_400_000) return t('time.hours', { count: Math.floor(delta / 3_600_000) })
      const date = new Date(value)
      return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    }

    /**
     * Admit only link targets a note may open.
     * @param href - raw target.
     * @returns the safe target, or null.
     */
    function safeHref(href) {
      const value = String(href ?? '').trim()
      if (value === '') return null
      return /^(https?:\/\/|mailto:)/iu.test(value) ? value : null
    }

    /**
     * Admit only image targets a note may load.
     * @param src - raw source.
     * @returns the safe source, or null.
     */
    function safeImageSrc(src) {
      const value = String(src ?? '').trim()
      return /^https?:\/\//iu.test(value) ? value : null
    }

    /**
     * Decide which text a quote action should use.
     *
     * The editor's own selection wins, then a selection in the rendered
     * preview, then the whole note when it fits the limit.
     *
     * @param input - editor text, preview text, whole content, and the limit.
     * @returns the text and its source, or an error code.
     */
    function pickQuoteText(input) {
      const editorText = String(input.editorText ?? '').trim()
      const previewText = String(input.previewText ?? '').trim()
      if (editorText !== '') return { text: editorText, source: 'selection' }
      if (previewText !== '') return { text: previewText, source: 'selection' }
      const content = String(input.content ?? '')
      if (content.trim() === '') return { error: 'empty' }
      if (content.length > input.limit) return { error: 'limit' }
      return { text: content, source: 'whole' }
    }

    // ── Markdown parser ─────────────────────────────────────────────────────

    /**
     * Match one inline `[label](target "title")` form.
     * @param text - inline source.
     * @param start - index of the opening bracket.
     * @returns the label, target, and end index, or null.
     */
    function matchInlineLink(text, start) {
      if (text[start] !== '[') return null
      let depth = 0
      let index = start
      for (; index < text.length; index += 1) {
        const char = text[index]
        if (char === '\\') {
          index += 1
          continue
        }
        if (char === '[') {
          depth += 1
          continue
        }
        if (char === ']') {
          depth -= 1
          if (depth === 0) break
        }
      }
      if (index >= text.length) return null
      const label = text.slice(start + 1, index)
      if (text[index + 1] !== '(') return null
      let cursor = index + 2
      let parens = 1
      for (; cursor < text.length; cursor += 1) {
        const char = text[cursor]
        if (char === '\\') {
          cursor += 1
          continue
        }
        if (char === '(') parens += 1
        if (char === ')') {
          parens -= 1
          if (parens === 0) break
        }
      }
      if (cursor >= text.length) return null
      let target = text.slice(index + 2, cursor).trim()
      if (target.startsWith('<')) {
        const close = target.indexOf('>')
        target = close === -1 ? target.slice(1) : target.slice(1, close)
      } else {
        const space = target.search(/\s/u)
        if (space !== -1) target = target.slice(0, space)
      }
      return { label, href: target, end: cursor + 1 }
    }

    /**
     * Normalize one code-span body the way CommonMark strips one padding space.
     * @param value - raw span text.
     * @returns the display text.
     */
    function normalizeCodeSpan(value) {
      const collapsed = value.replace(/\n/gu, ' ')
      if (collapsed.length >= 2 && collapsed.startsWith(' ') && collapsed.endsWith(' ') && collapsed.trim() !== '') {
        return collapsed.slice(1, -1)
      }
      return collapsed
    }

    /**
     * Find a closing emphasis marker that can legaly close.
     * @param text - inline source.
     * @param from - first search index.
     * @param marker - the marker run (`*`, `**`, `_`, `__`).
     * @param char - the marker character.
     * @returns the closing index, or -1.
     */
    function findEmphasisClose(text, from, marker, char) {
      let at = text.indexOf(marker, from)
      while (at !== -1) {
        const before = text[at - 1] ?? ''
        const after = text[at + marker.length] ?? ''
        const closes = before !== '\\' && !/\s/u.test(before)
        const underscoreSafe = char !== '_' || !/[A-Za-z0-9_]/u.test(after)
        if (closes && underscoreSafe) return at
        at = text.indexOf(marker, at + marker.length)
      }
      return -1
    }

    /**
     * Parse one inline Markdown line into text and element nodes.
     * @param source - inline source.
     * @returns the inline node list.
     */
    function parseInline(source) {
      const text = String(source ?? '')
      const nodes = []
      let buffer = ''
      let index = 0
      const flush = () => {
        if (buffer !== '') {
          nodes.push({ type: 'text', text: buffer })
          buffer = ''
        }
      }
      while (index < text.length) {
        const char = text[index]
        if (char === '\\' && index + 1 < text.length && ESCAPABLE_RE.test(text[index + 1])) {
          buffer += text[index + 1]
          index += 2
          continue
        }
        if (char === '`') {
          let run = 1
          while (text[index + run] === '`') run += 1
          const marker = '`'.repeat(run)
          const close = text.indexOf(marker, index + run)
          if (close !== -1) {
            flush()
            nodes.push({ type: 'code', text: normalizeCodeSpan(text.slice(index + run, close)) })
            index = close + run
            continue
          }
          buffer += marker
          index += run
          continue
        }
        if (char === '!' && text[index + 1] === '[') {
          const image = matchInlineLink(text, index + 1)
          if (image !== null) {
            flush()
            nodes.push({ type: 'image', src: image.href, alt: image.label })
            index = image.end
            continue
          }
        }
        if (char === '[') {
          const link = matchInlineLink(text, index)
          if (link !== null) {
            flush()
            nodes.push({ type: 'link', href: link.href, children: parseInline(link.label) })
            index = link.end
            continue
          }
        }
        if (char === '<') {
          const auto = /^<((?:https?:\/\/|mailto:)[^<>\s]+)>/iu.exec(text.slice(index))
          if (auto !== null) {
            flush()
            nodes.push({ type: 'link', href: auto[1], children: [{ type: 'text', text: auto[1] }] })
            index += auto[0].length
            continue
          }
          const email = /^<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>/u.exec(text.slice(index))
          if (email !== null) {
            flush()
            nodes.push({ type: 'link', href: `mailto:${email[1]}`, children: [{ type: 'text', text: email[1] }] })
            index += email[0].length
            continue
          }
        }
        if (char === '*' || char === '_') {
          const triple = text[index + 1] === char && text[index + 2] === char
          if (triple) {
            const closeTriple = text.indexOf(char + char + char, index + 3)
            if (closeTriple !== -1 && !/\s/u.test(text[index + 3] ?? '')) {
              flush()
              nodes.push({
                type: 'strong',
                children: [{ type: 'em', children: parseInline(text.slice(index + 3, closeTriple)) }],
              })
              index = closeTriple + 3
              continue
            }
          }
          const strong = text[index + 1] === char
          const marker = strong ? char + char : char
          const starts = (text[index + marker.length] ?? '') !== '' && !/\s/u.test(text[index + marker.length] ?? '')
          const openerOk = char !== '_' || !/[A-Za-z0-9_]/u.test(text[index - 1] ?? '')
          const close = starts && openerOk ? findEmphasisClose(text, index + marker.length, marker, char) : -1
          if (close !== -1) {
            flush()
            nodes.push({
              type: strong ? 'strong' : 'em',
              children: parseInline(text.slice(index + marker.length, close)),
            })
            index = close + marker.length
            continue
          }
          buffer += marker
          index += marker.length
          continue
        }
        if (char === '~' && text[index + 1] === '~') {
          const close = text.indexOf('~~', index + 2)
          if (close !== -1) {
            flush()
            nodes.push({ type: 'del', children: parseInline(text.slice(index + 2, close)) })
            index = close + 2
            continue
          }
          buffer += '~~'
          index += 2
          continue
        }
        if (char === '\n' && / {2,}$/u.test(buffer)) {
          buffer = buffer.replace(/ +$/u, '')
          flush()
          nodes.push({ type: 'break' })
          index += 1
          continue
        }
        buffer += char
        index += 1
      }
      flush()
      return nodes
    }

    /**
     * Test whether one line closes a fence of the given marker and size.
     * @param line - candidate line.
     * @param marker - fence character.
     * @param size - smallest run that closes.
     * @returns whether it closes.
     */
    function isFenceClose(line, marker, size) {
      const trimmed = line.replace(/^ +/u, '')
      let count = 0
      while (trimmed[count] === marker) count += 1
      return count >= size && trimmed.slice(count).trim() === ''
    }

    /**
     * Split one GFM table row into trimmed cells.
     * @param line - one source line.
     * @returns the cells, or null when the line is not a row.
     */
    function splitTableRow(line) {
      if (!line.includes('|')) return null
      const trimmed = line.trim().replace(/^\|/u, '').replace(/\|$/u, '')
      const cells = []
      let buffer = ''
      for (let index = 0; index < trimmed.length; index += 1) {
        const char = trimmed[index]
        if (char === '\\' && index + 1 < trimmed.length) {
          buffer += trimmed[index + 1]
          index += 1
          continue
        }
        if (char === '|') {
          cells.push(buffer.trim())
          buffer = ''
          continue
        }
        buffer += char
      }
      cells.push(buffer.trim())
      return cells
    }

    /**
     * Try to parse a GFM table starting at one line.
     * @param lines - all source lines.
     * @param start - candidate header index.
     * @returns the block and next index, or null.
     */
    function parseTable(lines, start) {
      const header = splitTableRow(lines[start])
      const delimiter = splitTableRow(lines[start + 1] ?? '')
      if (header === null || delimiter === null) return null
      if (delimiter.length !== header.length) return null
      if (!delimiter.every(cell => /^:?-{1,}:?$/u.test(cell))) return null
      const align = delimiter.map((cell) => {
        const left = cell.startsWith(':')
        const right = cell.endsWith(':')
        if (left && right) return 'center'
        if (right) return 'end'
        if (left) return 'start'
        return null
      })
      const rows = []
      let index = start + 2
      while (index < lines.length && lines[index].includes('|') && !/^\s*$/u.test(lines[index])) {
        const cells = splitTableRow(lines[index])
        if (cells === null) break
        rows.push(cells.map(cell => parseInline(cell)))
        index += 1
      }
      return { block: { type: 'table', align, header: header.map(cell => parseInline(cell)), rows }, next: index }
    }

    /**
     * Match one list-item line.
     * @param line - candidate line.
     * @returns the item shape, or null.
     */
    function parseListItem(line) {
      const match = /^( *)([-+*]|\d{1,9}[.)])([ \t]+)(.*)$/u.exec(line)
      if (match === null) return null
      if (match[1].length > 6) return null
      const ordered = /^\d/u.test(match[2])
      return {
        indent: match[1].length,
        ordered,
        start: ordered ? Number.parseInt(match[2], 10) : 1,
        contentIndent: match[1].length + match[2].length + match[3].length,
        text: match[4],
      }
    }

    /**
     * Parse one list block.
     * @param lines - all source lines.
     * @param start - first item index.
     * @returns the list block and next index, or null.
     */
    function parseList(lines, start) {
      const first = parseListItem(lines[start])
      if (first === null) return null
      const { indent, ordered } = first
      const items = []
      let index = start
      while (index < lines.length) {
        const item = parseListItem(lines[index])
        if (item === null) {
          if (/^\s*$/u.test(lines[index])) {
            const next = parseListItem(lines[index + 1] ?? '')
            if (next !== null && next.indent === indent && next.ordered === ordered) {
              index += 1
              continue
            }
          }
          break
        }
        if (item.indent !== indent || item.ordered !== ordered) break
        const body = [item.text]
        index += 1
        while (index < lines.length) {
          const current = lines[index]
          if (/^\s*$/u.test(current)) {
            const nextLine = lines[index + 1] ?? ''
            const next = parseListItem(nextLine)
            const lead = /^ */u.exec(nextLine)[0].length
            if (next !== null && next.indent === indent) {
              index += 1
              break
            }
            if ((next === null && lead > indent) || (next !== null && next.indent > indent)) {
              body.push('')
              index += 1
              continue
            }
            break
          }
          const lead = /^ */u.exec(current)[0].length
          const nested = parseListItem(current)
          if (lead > indent && (nested !== null || lead >= item.contentIndent)) {
            body.push(current.slice(Math.min(lead, item.contentIndent)))
            index += 1
            continue
          }
          break
        }
        while (body.length > 1 && body[body.length - 1] === '') body.pop()
        let task = null
        const taskMatch = /^\[([ xX])\]\s+(.*)$/u.exec(body[0])
        if (taskMatch !== null) {
          task = taskMatch[1].toLowerCase() === 'x'
          body[0] = taskMatch[2]
        }
        items.push({ task, blocks: parseBlocks(body) })
      }
      return { block: { type: 'list', ordered, start: first.start, items }, next: index }
    }

    /**
     * Test whether one line begins a block other than a paragraph.
     * @param line - candidate line.
     * @param next - the following line, for tables.
     * @returns whether a paragraph must stop before it.
     */
    function startsBlock(line, next) {
      if (/^\s*$/u.test(line)) return true
      if (/^ {0,3}(?:#{1,6}\s|`{3,}|~{3,})/u.test(line)) return true
      if (/^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/u.test(line)) return true
      if (/^ {0,3}>/u.test(line)) return true
      if (parseListItem(line) !== null) return true
      if (line.includes('|') && next !== undefined) {
        const delimiter = splitTableRow(next)
        if (delimiter !== null && delimiter.every(cell => /^:?-{1,}:?$/u.test(cell))) return true
      }
      return false
    }

    /**
     * Parse a list of block-level nodes.
     * @param lines - source lines.
     * @returns the block nodes.
     */
    function parseBlocks(lines) {
      const blocks = []
      let index = 0
      while (index < lines.length) {
        const line = lines[index]
        if (/^\s*$/u.test(line)) {
          index += 1
          continue
        }
        const fence = /^ {0,3}(`{3,}|~{3,})\s*(.*)$/u.exec(line)
        if (fence !== null) {
          const marker = fence[1][0]
          const size = fence[1].length
          const info = fence[2].trim()
          const indent = /^ */u.exec(line)[0].length
          const body = []
          index += 1
          while (index < lines.length && !isFenceClose(lines[index], marker, size)) {
            const lead = /^ */u.exec(lines[index])[0].length
            body.push(lines[index].slice(Math.min(indent, lead)))
            index += 1
          }
          if (index < lines.length) index += 1
          blocks.push({
            type: 'code',
            lang: info === '' ? null : info.split(/\s+/u)[0],
            text: body.join('\n'),
          })
          continue
        }
        const heading = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/u.exec(line)
        if (heading !== null) {
          blocks.push({ type: 'heading', level: heading[1].length, inline: parseInline(heading[2]) })
          index += 1
          continue
        }
        if (/^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/u.test(line)) {
          blocks.push({ type: 'hr' })
          index += 1
          continue
        }
        if (/^ {0,3}>/u.test(line)) {
          const inner = []
          while (index < lines.length) {
            if (/^\s*$/u.test(lines[index])) {
              if (!/^ {0,3}>/u.test(lines[index + 1] ?? '')) break
              inner.push('')
              index += 1
              continue
            }
            if (!/^ {0,3}>/u.test(lines[index])) break
            inner.push(lines[index].replace(/^ {0,3}>\s?/u, ''))
            index += 1
          }
          blocks.push({ type: 'quote', blocks: parseBlocks(inner) })
          continue
        }
        const table = parseTable(lines, index)
        if (table !== null) {
          blocks.push(table.block)
          index = table.next
          continue
        }
        const list = parseList(lines, index)
        if (list !== null) {
          blocks.push(list.block)
          index = list.next
          continue
        }
        const paragraph = []
        while (index < lines.length && !startsBlock(lines[index], lines[index + 1])) {
          paragraph.push(lines[index])
          index += 1
        }
        if (paragraph.length === 0) {
          paragraph.push(lines[index])
          index += 1
        }
        blocks.push({ type: 'paragraph', inline: parseInline(paragraph.join('\n')) })
      }
      return blocks
    }

    /**
     * Parse one Markdown document into a pure block tree.
     * @param source - Markdown source.
     * @returns the block list.
     */
    function parseMarkdown(source) {
      const text = String(source ?? '').replace(/\r\n?/gu, '\n').replace(/\t/gu, '    ')
      return parseBlocks(text.split('\n'))
    }

    // ── Markdown renderer ───────────────────────────────────────────────────

    /**
     * Render one inline node list.
     * @param nodes - inline nodes.
     * @param prefix - key prefix.
     * @returns React children.
     */
    function renderInline(nodes, prefix) {
      return nodes.map((node, index) => {
        const key = `${prefix}-i${index}`
        switch (node.type) {
          case 'text':
            return node.text
          case 'strong':
            return h('strong', { key, className: 'dsh-notes-md-strong' }, renderInline(node.children, key))
          case 'em':
            return h('em', { key, className: 'dsh-notes-md-em' }, renderInline(node.children, key))
          case 'del':
            return h('del', { key, className: 'dsh-notes-md-del' }, renderInline(node.children, key))
          case 'code':
            return h('code', { key, className: 'dsh-notes-md-code-inline' }, node.text)
          case 'break':
            return h('br', { key })
          case 'link': {
            const href = safeHref(node.href)
            if (href === null) {
              return h('span', { key, className: 'dsh-notes-md-link dsh-notes-md-link-blocked' }, renderInline(node.children, key))
            }
            return h(
              'a',
              { key, className: 'dsh-notes-md-link', href, target: '_blank', rel: 'noreferrer noopener' },
              renderInline(node.children, key),
            )
          }
          case 'image': {
            const src = safeImageSrc(node.src)
            if (src === null) {
              return h('span', { key, className: 'dsh-notes-md-image-alt' }, node.alt === '' ? node.src : node.alt)
            }
            return h('img', {
              key,
              className: 'dsh-notes-md-image',
              src,
              alt: node.alt,
              loading: 'lazy',
              referrerPolicy: 'no-referrer',
            })
          }
          default:
            return node.text ?? null
        }
      })
    }

    /**
     * Render one block node.
     * @param block - block node.
     * @param key - React key.
     * @returns the element.
     */
    function renderBlock(block, key) {
      switch (block.type) {
        case 'heading':
          return h(
            `h${block.level}`,
            { key, className: `dsh-notes-md-heading dsh-notes-md-h${block.level}` },
            renderInline(block.inline, key),
          )
        case 'paragraph':
          return h('p', { key, className: 'dsh-notes-md-paragraph' }, renderInline(block.inline, key))
        case 'code':
          return h(
            'pre',
            { key, className: 'dsh-notes-md-pre', 'data-lang': block.lang ?? undefined },
            h('code', { className: 'dsh-notes-md-code-block' }, block.text),
          )
        case 'quote':
          return h('blockquote', { key, className: 'dsh-notes-md-quote' }, renderBlocks(block.blocks, key))
        case 'hr':
          return h('hr', { key, className: 'dsh-notes-md-hr' })
        case 'list': {
          const Tag = block.ordered ? 'ol' : 'ul'
          const props = { key, className: 'dsh-notes-md-list' }
          if (block.ordered && block.start !== 1) props.start = block.start
          return h(Tag, props, block.items.map((item, index) => h(
            'li',
            {
              key: `${key}-li${index}`,
              className: item.task === null ? 'dsh-notes-md-item' : 'dsh-notes-md-item dsh-notes-md-task',
            },
            item.task === null
              ? null
              : h('input', {
                type: 'checkbox',
                className: 'dsh-notes-md-check',
                defaultChecked: item.task,
                disabled: true,
                tabIndex: -1,
              }),
            h('div', { className: 'dsh-notes-md-item-body' }, renderBlocks(item.blocks, `${key}-li${index}`)),
          )))
        }
        case 'table':
          return h(
            'div',
            { key, className: 'dsh-notes-md-table-wrap' },
            h(
              'table',
              { className: 'dsh-notes-md-table' },
              h('thead', null, h(
                'tr',
                null,
                block.header.map((cell, index) => h(
                  'th',
                  {
                    key: `${key}-th${index}`,
                    className: 'dsh-notes-md-th',
                    style: block.align[index] === null ? undefined : { textAlign: block.align[index] },
                  },
                  renderInline(cell, `${key}-th${index}`),
                )),
              )),
              h('tbody', null, block.rows.map((row, rowIndex) => h(
                'tr',
                { key: `${key}-tr${rowIndex}` },
                row.map((cell, cellIndex) => h(
                  'td',
                  {
                    key: `${key}-td${rowIndex}-${cellIndex}`,
                    className: 'dsh-notes-md-td',
                    style: block.align[cellIndex] === null ? undefined : { textAlign: block.align[cellIndex] },
                  },
                  renderInline(cell, `${key}-td${rowIndex}-${cellIndex}`),
                )),
              ))),
            ),
          )
        default:
          return null
      }
    }

    /**
     * Render a block list.
     * @param blocks - block nodes.
     * @param prefix - key prefix.
     * @returns React children.
     */
    function renderBlocks(blocks, prefix) {
      return blocks.map((block, index) => renderBlock(block, `${prefix}-b${index}`))
    }

    // ── icons ───────────────────────────────────────────────────────────────

    /**
     * The plugin glyph, shared by the guide card and the command row.
     * @param props - optional size.
     * @returns the SVG element.
     */
    function NotesGlyph(props) {
      const size = props?.size ?? 16
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.35,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: 'false',
        },
        h('path', { d: 'M3.4 2.6h6.1l3.1 3.1v7.7a0.9 0.9 0 0 1-0.9 0.9H3.4a0.9 0.9 0 0 1-0.9-0.9V3.5a0.9 0.9 0 0 1 0.9-0.9Z' }),
        h('path', { d: 'M9.4 2.7v3.2h3.2' }),
        h('path', { d: 'M5.3 8.4h5.1M5.3 10.9h3.4' }),
      )
    }

    /**
     * One small toolbar glyph.
     * @param props - glyph name and size.
     * @returns the SVG element.
     */
    function ToolbarGlyph(props) {
      const size = props.size ?? 16
      const paths = {
        list: ['M3 4.5h10M3 8h10M3 11.5h10'],
        quote: ['M3.2 4.4h9.6M3.2 8h7.4M3.2 11.6h5.2'],
        save: ['M8 3v7M5.3 7.4 8 10.1l2.7-2.7M3.4 12.5h9.2'],
        more: ['M3.6 8h.01M8 8h.01M12.4 8h.01'],
        plus: ['M8 3.4v9.2M3.4 8h9.2'],
        close: ['M4.5 4.5l7 7M11.5 4.5l-7 7'],
        trash: ['M3.2 4.7h9.6', 'M6.4 4.7V3.3h3.2v1.4', 'M4.6 4.7l.5 8.2a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.5-8.2', 'M6.8 7.1v4.3M9.2 7.1v4.3'],
        check: ['M3.6 8.4l2.8 2.8 6-6'],
      }
      const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }
      if (props.name === 'more') {
        return h(
          'svg',
          { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true, focusable: 'false' },
          h('circle', { cx: 3.6, cy: 8, r: 1.05, fill: 'currentColor' }),
          h('circle', { cx: 8, cy: 8, r: 1.05, fill: 'currentColor' }),
          h('circle', { cx: 12.4, cy: 8, r: 1.05, fill: 'currentColor' }),
        )
      }
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true, focusable: 'false', ...stroke },
        (paths[props.name] ?? []).map((path, index) => h('path', { key: index, d: path })),
      )
    }

    // ── styles ──────────────────────────────────────────────────────────────

    /** The single stylesheet owned by this plugin; every color is a theme token. */
    const STYLE = [
      '.dsh-notes-root{display:flex;flex-direction:column;height:100%;min-height:0;position:relative;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,var(--dsw-font,inherit));font-size:13px;line-height:1.6}',
      '.dsh-notes-toolbar{display:flex;align-items:center;gap:2px;padding:6px 8px 4px;flex:0 0 auto}',
      '.dsh-notes-subbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 6px;padding:0 8px 6px;flex:0 0 auto;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dsh-notes-title{flex:1 1 auto;min-width:0;border:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:600;line-height:24px;padding:1px 6px;border-radius:var(--dsw-radius-sm)}',
      '.dsh-notes-title::placeholder{color:var(--dsw-alias-label-tertiary);font-weight:400}',
      '.dsh-notes-title:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:0}',
      '.dsh-notes-icon{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;flex:0 0 auto;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0}',
      '@media (hover:hover){.dsh-notes-icon:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '.dsh-notes-icon:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsh-notes-icon[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover-accent);color:var(--dsw-alias-label-primary)}',
      '.dsh-notes-icon:disabled{color:var(--dsw-alias-label-tertiary);cursor:default;background:transparent}',
      '.dsh-notes-views{display:inline-flex;padding:1px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);flex:0 0 auto}',
      '.dsh-notes-view{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:18px;padding:1px 8px;border-radius:calc(var(--dsw-radius-sm) - 1px);cursor:pointer;white-space:nowrap}',
      '.dsh-notes-view[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary)}',
      '.dsh-notes-view:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:0}',
      '.dsh-notes-status{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;max-width:100%}',
      '.dsh-notes-status[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.dsh-notes-status[data-tone="success"]{color:var(--dsw-alias-state-success-primary)}',
      '.dsh-notes-banner{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:1.5;flex:0 0 auto}',
      '.dsh-notes-banner-title{font-weight:600}',
      '.dsh-notes-banner-detail{color:var(--dsw-alias-label-secondary);flex:1 1 100%}',
      '.dsh-notes-banner[data-kind="error"]{border-left:3px solid var(--dsw-alias-state-error-primary)}',
      '.dsh-notes-banner[data-kind="warn"]{border-left:3px solid var(--dsw-alias-state-warn-primary)}',
      '.dsh-notes-action{font:inherit;font-size:12px;line-height:22px;padding:0 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap}',
      '@media (hover:hover){.dsh-notes-action:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.dsh-notes-action:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsh-notes-mask{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 55%,transparent);backdrop-filter:blur(6px);animation:dsh-notes-fade .14s ease-out}',
      '.dsh-notes-modal{box-sizing:border-box;display:flex;flex-direction:column;width:min(520px,100%);max-height:min(620px,calc(100vh - 48px));overflow:hidden;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-panel,16px);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);animation:dsh-notes-fade .14s ease-out}',
      '.dsh-notes-modal-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;padding:12px 12px 10px 18px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dsh-notes-modal-title{margin:0;font-size:15px;line-height:22px;font-weight:600}',
      '.dsh-notes-modal-count{min-width:18px;height:18px;padding:0 6px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px;text-align:center;box-sizing:border-box}',
      '.dsh-notes-modal-new{display:inline-flex;align-items:center;gap:4px;margin-left:auto;height:26px;padding:0 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}',
      '@media (hover:hover){.dsh-notes-modal-new:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.dsh-notes-modal-new:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsh-notes-modal-close{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '@media (hover:hover){.dsh-notes-modal-close:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '.dsh-notes-modal-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsh-notes-modal-notice{flex:0 0 auto;padding:8px 18px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
      '.dsh-notes-modal-notice[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.dsh-notes-modal-notice[data-tone="success"]{color:var(--dsw-alias-state-success-primary)}',
      '.dsh-notes-modal-list{list-style:none;margin:0;padding:6px;flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}',
      '.dsh-notes-modal-row{display:flex;align-items:center;gap:4px;padding:2px;border-radius:var(--dsw-radius-sm)}',
      '@media (hover:hover){.dsh-notes-modal-row:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.dsh-notes-modal-row[data-active="true"]{background:var(--dsw-alias-interactive-bg-hover-accent)}',
      '.dsh-notes-modal-item{display:flex;flex:1 1 auto;min-width:0;flex-direction:column;align-items:flex-start;gap:1px;border:0;background:transparent;padding:6px 8px;border-radius:var(--dsw-radius-sm);text-align:left;font:inherit;color:inherit;cursor:pointer}',
      '.dsh-notes-modal-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.dsh-notes-modal-item-title{max-width:100%;font-size:13px;line-height:19px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dsh-notes-modal-item-meta{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
      '.dsh-notes-modal-check{flex:none;display:inline-flex;align-items:center;margin-right:2px;color:var(--dsw-alias-brand-primary)}',
      '.dsh-notes-modal-delete{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:26px;padding:0 7px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;line-height:18px;cursor:pointer;white-space:nowrap}',
      '@media (hover:hover){.dsh-notes-modal-delete:hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}}',
      '.dsh-notes-modal-delete:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsh-notes-modal-delete[data-confirm="true"]{border:1px solid var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);font-weight:600}',
      '.dsh-notes-modal-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:36px 20px;text-align:center;color:var(--dsw-alias-label-secondary)}',
      '.dsh-notes-modal-empty-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dsh-notes-modal-empty-hint{font-size:12px;line-height:1.6}',
      '@keyframes dsh-notes-fade{from{opacity:0}to{opacity:1}}',
      '@media (prefers-reduced-motion:reduce){.dsh-notes-mask,.dsh-notes-modal{animation:none}}',
      '.dsh-notes-body{display:flex;flex:1 1 auto;min-height:0;min-width:0}',
      '.dsh-notes-split-row{flex-direction:row}',
      '.dsh-notes-split-column{flex-direction:column}',
      '.dsh-notes-pane{display:flex;flex-direction:column;flex:1 1 0;min-width:0;min-height:0;overflow:hidden}',
      '.dsh-notes-split-row>.dsh-notes-pane+.dsh-notes-pane{border-left:1px solid var(--dsw-alias-border-l1)}',
      '.dsh-notes-split-column>.dsh-notes-pane+.dsh-notes-pane{border-top:1px solid var(--dsw-alias-border-l1)}',
      '.dsh-notes-editor{flex:1 1 auto;min-height:0;width:100%;box-sizing:border-box;resize:none;border:none;background:transparent;color:var(--dsw-alias-label-primary);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12.5px;line-height:1.7;padding:10px 12px 24px;outline:none;scrollbar-width:thin}',
      '.dsh-notes-editor::placeholder{color:var(--dsw-alias-label-tertiary)}',
      '.dsh-notes-preview{flex:1 1 auto;min-height:0;overflow:auto;padding:10px 14px 28px;font:var(--dsw-font-markdown-base,13px/1.72 var(--dsw-font-family,inherit));overflow-wrap:anywhere;scrollbar-width:thin}',
      '.dsh-notes-preview-empty{color:var(--dsw-alias-label-tertiary);font-size:12.5px;line-height:1.6;text-align:center;padding-top:32px}',
      '.dsh-notes-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}',
      '.dsh-notes-center{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;flex:1 1 auto;padding:32px 20px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.6}',
      '.dsh-notes-center-title{font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dsh-notes-center-hint{max-width:32ch}',
      '.dsh-notes-menu{position:absolute;top:34px;right:6px;z-index:20;min-width:190px;max-width:calc(100% - 12px);padding:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-overlay);box-shadow:var(--dsw-elevation-prominent)}',
      '.dsh-notes-menu-item{display:block;width:100%;border:none;background:transparent;border-radius:var(--dsw-radius-sm);padding:6px 8px;text-align:left;font:inherit;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary);cursor:pointer}',
      '@media (hover:hover){.dsh-notes-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.dsh-notes-menu-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.dsh-notes-menu-item[data-kind="danger"]{color:var(--dsw-alias-state-error-primary)}',
      '.dsh-notes-menu-sep{height:1px;margin:4px 2px;background:var(--dsw-alias-border-l1)}',
      '.dsh-notes-menu-note{padding:4px 8px 2px;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dsh-notes-md>*:first-child{margin-top:0}',
      '.dsh-notes-md>*:last-child{margin-bottom:0}',
      '.dsh-notes-md-heading{margin:1em 0 0.45em;font-weight:600;line-height:1.35}',
      '.dsh-notes-md-h1{font:var(--dsw-font-markdown-h1,600 18px/1.35 var(--dsw-font-family,inherit))}',
      '.dsh-notes-md-h2{font:var(--dsw-font-markdown-h2,600 16px/1.4 var(--dsw-font-family,inherit))}',
      '.dsh-notes-md-h3{font:var(--dsw-font-markdown-h3,600 15px/1.4 var(--dsw-font-family,inherit))}',
      '.dsh-notes-md-h4,.dsh-notes-md-h5,.dsh-notes-md-h6{font:var(--dsw-font-markdown-h4,600 14px/1.4 var(--dsw-font-family,inherit))}',
      '.dsh-notes-md-paragraph{margin:0.6em 0;white-space:pre-wrap}',
      '.dsh-notes-md-strong{font-weight:600}',
      '.dsh-notes-md-em{font-style:italic}',
      '.dsh-notes-md-del{text-decoration:line-through;color:var(--dsw-alias-label-secondary)}',
      '.dsh-notes-md-link{color:var(--dsw-alias-brand-primary);text-decoration:none;word-break:break-all}',
      '.dsh-notes-md-link:hover{text-decoration:underline}',
      '.dsh-notes-md-link-blocked{color:var(--dsw-alias-label-secondary);text-decoration:underline dotted}',
      '.dsh-notes-md-code-inline{padding:0 3px;border-radius:4px;background:var(--dsw-alias-markdown-inline-code,var(--dsw-alias-bg-layer-2));font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:0.92em}',
      '.dsh-notes-md-pre{margin:0.7em 0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-2));overflow:auto;scrollbar-width:thin}',
      '.dsh-notes-md-code-block{font:var(--dsw-font-markdown-code-block,12px/1.6 var(--ds-font-family-code,ui-monospace,monospace));white-space:pre;color:var(--dsw-alias-label-primary)}',
      '.dsh-notes-md-quote{margin:0.7em 0;padding:2px 0 2px 10px;border-left:3px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}',
      '.dsh-notes-md-hr{margin:1em 0;border:none;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.dsh-notes-md-list{margin:0.5em 0;padding-left:1.5em}',
      '.dsh-notes-md-item{margin:0.2em 0}',
      '.dsh-notes-md-item-body{flex:1 1 auto;min-width:0}',
      '.dsh-notes-md-task{display:flex;gap:6px;align-items:flex-start;list-style:none}',
      '.dsh-notes-md-check{margin:0.3em 0 0;flex:0 0 auto;accent-color:var(--dsw-alias-brand-primary)}',
      '.dsh-notes-md-table-wrap{margin:0.7em 0;overflow-x:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);scrollbar-width:thin}',
      '.dsh-notes-md-table{border-collapse:collapse;font-size:12.5px;min-width:100%}',
      '.dsh-notes-md-th,.dsh-notes-md-td{padding:5px 9px;border-bottom:1px solid var(--dsw-alias-border-l1);border-right:1px solid var(--dsw-alias-border-l1);text-align:left;vertical-align:top}',
      '.dsh-notes-md-th{background:var(--dsw-alias-bg-layer-2);font-weight:600}',
      '.dsh-notes-md-table tr:last-child .dsh-notes-md-td{border-bottom:none}',
      '.dsh-notes-md-th:last-child,.dsh-notes-md-td:last-child{border-right:none}',
      '.dsh-notes-md-image{max-width:100%;border-radius:var(--dsw-radius-sm)}',
      '.dsh-notes-md-image-alt{color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.dsh-notes-spin{width:14px;height:14px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:dsh-notes-spin 0.9s linear infinite}',
      '@keyframes dsh-notes-spin{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion:reduce){.dsh-notes-spin{animation:none}}',
    ].join('\n')

    // ── Markdown view ───────────────────────────────────────────────────────

    /**
     * Render Markdown with a re-parse debounce.
     * @param props - source and translate function.
     * @returns the preview element.
     */
    function MarkdownView(props) {
      const [delayed, setDelayed] = useState(props.source)
      useEffect(() => {
        const timer = window.setTimeout(() => setDelayed(props.source), PREVIEW_DEBOUNCE_MS)
        return () => window.clearTimeout(timer)
      }, [props.source])
      const blocks = useMemo(() => {
        try {
          return parseMarkdown(delayed)
        } catch {
          return null
        }
      }, [delayed])
      if (blocks === null) {
        return h('div', { className: 'dsh-notes-md' }, h('p', { className: 'dsh-notes-md-paragraph' }, delayed))
      }
      if (blocks.length === 0) {
        return h('div', { className: 'dsh-notes-preview-empty' }, props.t('preview.empty'))
      }
      return h('div', { className: 'dsh-notes-md' }, renderBlocks(blocks, 'md'))
    }

    // ── panel ───────────────────────────────────────────────────────────────

    /**
     * Compose the transport error that carries a stable code and payload.
     * @param code - failure code.
     * @param message - human-readable reason.
     * @param payload - the decoded response, when one existed.
     * @returns the error to throw.
     */
    function noteFailure(code, message, payload) {
      const error = new Error(message)
      error.code = code
      if (payload !== undefined) error.payload = payload
      return error
    }

    /**
     * Describe a thrown value without leaking a stack.
     * @param error - thrown value.
     * @returns a short message.
     */
    function messageOf(error) {
      if (error instanceof Error) return error.message
      return String(error)
    }

    /**
     * Call one Host route and decode its JSON envelope.
     * @param path - path under the plugin prefix.
     * @param init - fetch options.
     * @returns the decoded successful payload.
     */
    async function hostRequest(path, init) {
      const options = init ?? {}
      const headers = { ...GUARD, ...(options.headers ?? {}) }
      let response
      try {
        response = await fetch(new URL(ROUTE + path, window.location.href), {
          credentials: 'same-origin',
          ...options,
          headers,
        })
      } catch (error) {
        if (error !== null && typeof error === 'object' && error.name === 'AbortError') throw error
        throw noteFailure('network', messageOf(error))
      }
      let payload
      try {
        payload = await response.json()
      } catch {
        throw noteFailure('backend', `HTTP ${response.status}`)
      }
      if (payload === null || typeof payload !== 'object') throw noteFailure('backend', `HTTP ${response.status}`)
      if (payload.ok !== true) throw noteFailure(payload.code ?? 'backend', payload.message ?? `HTTP ${response.status}`, payload)
      return payload
    }

    /**
     * Build one list row for a locally echoed note.
     * @param note - full note from create/read.
     * @returns the row shape the list renders.
     */
    function rowOf(note) {
      return {
        id: note.id,
        title: note.title,
        display: displayTitleOf(note.title, note.content),
        chars: note.content.length,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      }
    }

    /**
     * Truncate a text for the composer quote summary.
     * @param text - full quote text.
     * @returns the preview line.
     */
    function quotePreview(text) {
      const flat = text.replace(/\s+/gu, ' ').trim()
      return flat.length > QUOTE_PREVIEW_CHARS ? `${flat.slice(0, QUOTE_PREVIEW_CHARS)}…` : flat
    }

    /**
     * The Sidebar tab body.
     * @param props - slot standard props, the registered context, and copy.
     * @returns the notebook panel.
     */
    function NotesBody(props) {
      const t = typeof props.t === 'function' ? props.t : props.fallbackT
      const inputActions = props.inputActions
      const appCtx = props.appCtx
      const useInput = props.useInput
      const useTabInfo = props.useTabInfo

      const rootRef = useRef(null)
      const editorRef = useRef(null)
      const previewRef = useRef(null)
      const menuRef = useRef(null)
      const menuButtonRef = useRef(null)
      const listButtonRef = useRef(null)
      const modalRef = useRef(null)
      const modalCloseRef = useRef(null)
      const saveTimer = useRef(null)
      const saveChain = useRef(Promise.resolve())
      const deletedNote = useRef(null)
      const pollFailures = useRef(0)
      const live = useRef({})
      const api = useRef({})

      const [status, setStatus] = useState('loading')
      const [error, setError] = useState(null)
      const [notes, setNotes] = useState([])
      const [currentId, setCurrentId] = useState(null)
      const [title, setTitle] = useState('')
      const [content, setContent] = useState('')
      const [chars, setChars] = useState(0)
      const [savedVersion, setSavedVersion] = useState(0)
      const [dirty, setDirty] = useState(false)
      const [saveState, setSaveState] = useState('saved')
      const [view, setView] = useState('edit')
      const [modalOpen, setModalOpen] = useState(false)
      const [menuOpen, setMenuOpen] = useState(false)
      const [confirmDeleteId, setConfirmDeleteId] = useState(null)
      const [banner, setBanner] = useState(null)
      const [notice, setNotice] = useState(null)
      const [width, setWidth] = useState(0)
      const [reloadToken, setReloadToken] = useState(0)

      let visible = true
      if (typeof useTabInfo === 'function') {
        try {
          const info = useTabInfo()
          visible = info === null || info === undefined ? true : info.tab.visible !== false
        } catch {
          visible = true
        }
      }
      const draft = typeof useInput === 'function' ? useInput(state => state.draft) : ''

      /** Show one transient status line. */
      const notify = (text, tone) => setNotice({ text, tone: tone ?? 'info', seq: Date.now() })

      /**
       * Fetch the note list.
       * @returns the Host snapshot.
       */
      async function refreshState() {
        const state = await hostRequest('/state')
        setNotes(state.notes)
        return state
      }

      /**
       * Load one note into the editor.
       * @param id - note id.
       */
      async function loadNote(id) {
        const result = await hostRequest(`/note?id=${encodeURIComponent(id)}`)
        const note = result.note
        setCurrentId(note.id)
        setTitle(note.title)
        setContent(note.content)
        setChars(note.content.length)
        setSavedVersion(note.updatedAt)
        setDirty(false)
        setSaveState('saved')
        setBanner(null)
        setConfirmDeleteId(null)
        deletedNote.current = null
        writeSelected(note.id)
      }

      /**
       * Replace the editor with the latest Host version of the open note.
       * @returns nothing.
       */
      async function reloadCurrent() {
        if (live.current.currentId === null) return
        try {
          await loadNote(live.current.currentId)
        } catch (failure) {
          notify(t('notice.loadFailed', { message: messageOf(failure) }), 'error')
        }
      }

      /**
       * Send the pending edit when one exists.
       * @param versionOverride - version to accept as the base (used to overwrite).
       * @returns whether the note is saved and clean afterwards.
       */
      function flushSave(versionOverride) {
        if (saveTimer.current !== null) {
          window.clearTimeout(saveTimer.current)
          saveTimer.current = null
        }
        const noteId = live.current.currentId
        if (noteId === null) return Promise.resolve(false)
        if (!live.current.dirty && versionOverride === undefined) return Promise.resolve(true)
        const run = saveChain.current.then(() => persistCurrent(noteId, versionOverride))
        saveChain.current = run.catch(() => {})
        return run
      }

      /**
       * Write the open note once, behind any earlier save.
       *
       * The snapshot is captured when the save actually runs, so a queued save
       * after an earlier one uses the version that earlier save produced.
       *
       * @param noteId - the note the save belongs to.
       * @param versionOverride - version to accept as the base (used to overwrite).
       * @returns whether the note is saved and clean afterwards.
       */
      async function persistCurrent(noteId, versionOverride) {
        if (live.current.currentId !== noteId) return true
        if (!live.current.dirty && versionOverride === undefined) return true
        setSaveState('saving')
        const snapshot = {
          id: noteId,
          title: live.current.title,
          content: live.current.content,
          expectedUpdatedAt: versionOverride ?? live.current.savedVersion,
        }
        try {
          const result = await hostRequest('/update', {
            method: 'POST',
            headers: JSON_HEADERS,
            body: JSON.stringify(snapshot),
          })
          if (live.current.currentId === noteId) {
            const changed = live.current.title !== snapshot.title || live.current.content !== snapshot.content
            setSavedVersion(result.note.updatedAt)
            setDirty(changed)
            setSaveState(changed ? 'dirty' : 'saved')
            setBanner(null)
            if (changed) scheduleSave()
          }
          void refreshState().catch(() => {})
          return true
        } catch (failure) {
          if (live.current.currentId === noteId) {
            if (failure.code === 'not-found') {
              deletedNote.current = noteId
              setBanner({ kind: 'deleted' })
              setDirty(false)
              setSaveState('error')
            } else if (failure.code === 'conflict') {
              setBanner({ kind: 'conflict', version: failure.payload?.note?.updatedAt })
              setSaveState('dirty')
            } else {
              setSaveState('error')
              notify(t('notice.saveFailed'), 'error')
            }
          }
          return false
        }
      }

      /** Arm the autosave timer. */
      function scheduleSave() {
        if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
        saveTimer.current = window.setTimeout(() => {
          saveTimer.current = null
          void api.current.flushSave()
        }, SAVE_DEBOUNCE_MS)
      }

      /**
       * Create an empty note and focus its editor.
       * @returns nothing.
       */
      async function createNote() {
        try {
          if (live.current.dirty) {
            const saved = await api.current.flushSave()
            if (!saved && deletedNote.current === null) return
          }
          const result = await hostRequest('/create', {
            method: 'POST',
            headers: JSON_HEADERS,
            body: '{}',
          })
          const row = rowOf(result.note)
          setNotes(previous => [row, ...previous.filter(item => item.id !== row.id)])
          setModalOpen(false)
          setConfirmDeleteId(null)
          // Load the created note through the same path as every other note, so
          // the editor state always matches the note the panel shows.
          await api.current.loadNote(row.id)
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => { if (editorRef.current !== null) editorRef.current.focus() })
          }
        } catch (failure) {
          notify(t('notice.createFailed', { message: messageOf(failure) }), 'error')
        }
      }

      /**
       * Switch the editor to another note, saving the current one first.
       * @param id - target note id.
       * @returns nothing.
       */
      async function selectNote(id) {
        if (id === live.current.currentId) {
          setModalOpen(false)
          setConfirmDeleteId(null)
          editorFocus.request()
          return
        }
        if (live.current.dirty) {
          const saved = await api.current.flushSave()
          if (!saved && deletedNote.current === null) {
            notify(t('notice.saveFailed'), 'error')
            return
          }
        }
        try {
          await loadNote(id)
          setModalOpen(false)
          setConfirmDeleteId(null)
          editorFocus.request()
        } catch (failure) {
          notify(t('notice.loadFailed', { message: messageOf(failure) }), 'error')
        }
      }

      /**
       * Keep the editor's text by writing it into a new note.
       *
       * Used when the open note disappeared underneath unsaved edits.
       *
       * @returns nothing.
       */
      async function saveAsNewNote() {
        try {
          const result = await hostRequest('/create', {
            method: 'POST',
            headers: JSON_HEADERS,
            body: JSON.stringify({ title: live.current.title, content: live.current.content }),
          })
          const row = rowOf(result.note)
          setNotes(previous => [row, ...previous.filter(item => item.id !== row.id)])
          await loadNote(row.id)
        } catch (failure) {
          notify(t('notice.createFailed', { message: messageOf(failure) }), 'error')
        }
      }

      /**
       * Delete one note, moving the editor to the next one when it was open.
       * @param id - note id from the dialog.
       * @returns nothing.
       */
      async function deleteNote(id) {
        setConfirmDeleteId(null)
        try {
          await hostRequest('/delete', {
            method: 'POST',
            headers: JSON_HEADERS,
            body: JSON.stringify({ id }),
          })
          const remaining = notes.filter(row => row.id !== id)
          setNotes(remaining)
          if (id !== live.current.currentId) return
          setBanner(null)
          if (remaining.length > 0) {
            await loadNote(remaining[0].id)
          } else {
            setCurrentId(null)
            setTitle('')
            setContent('')
            setChars(0)
            setSavedVersion(0)
            setDirty(false)
            setSaveState('saved')
            deletedNote.current = null
            setModalOpen(false)
          }
        } catch (failure) {
          notify(t('notice.deleteFailed', { message: messageOf(failure) }), 'error')
        }
      }

      /**
       * Write the open note to a local file.
       * @param format - `md` or `txt`.
       * @returns nothing.
       */
      async function exportNote(format) {
        setMenuOpen(false)
        if (live.current.currentId === null) return
        if (live.current.dirty) {
          const saved = await api.current.flushSave()
          if (!saved) {
            notify(t('notice.saveFailed'), 'error')
            return
          }
        }
        const folder = readFolder()
        try {
          const result = await hostRequest('/export', {
            method: 'POST',
            headers: JSON_HEADERS,
            body: JSON.stringify({
              id: live.current.currentId,
              format,
              ...(folder === undefined ? {} : { directory: folder }),
            }),
          })
          notify(t('notice.exported', { path: result.path }), 'success')
        } catch (failure) {
          notify(t('notice.exportFailed', { message: messageOf(failure) }), 'error')
        }
      }

      /** Ask the Host's directory picker for the next export folder. */
      async function pickFolder() {
        setMenuOpen(false)
        const workspace = appCtx === undefined ? undefined : appCtx.get('uiWorkspace')
        if (workspace === undefined || typeof workspace.pickDirectory !== 'function') {
          notify(t('notice.folderUnavailable'), 'error')
          return
        }
        try {
          const picked = await workspace.pickDirectory()
          if (typeof picked === 'string' && picked !== '') {
            writeFolder(picked)
            notify(t('notice.folderSet', { path: picked }), 'success')
          }
        } catch (failure) {
          notify(messageOf(failure), 'error')
        }
      }

      /** Read the editor's own selection. */
      function editorSelection() {
        const editor = editorRef.current
        if (editor === null) return ''
        // A selection the user cannot see must not win over the preview's.
        if (document.activeElement !== editor) return ''
        const start = typeof editor.selectionStart === 'number' ? editor.selectionStart : 0
        const end = typeof editor.selectionEnd === 'number' ? editor.selectionEnd : 0
        return end > start ? editor.value.slice(start, end) : ''
      }

      /** Read a selection made inside the rendered preview. */
      function previewSelection() {
        const preview = previewRef.current
        if (preview === null) return ''
        const selection = typeof document.getSelection === 'function' ? document.getSelection() : null
        if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return ''
        const range = selection.getRangeAt(0)
        if (!preview.contains(range.startContainer) || !preview.contains(range.endContainer)) return ''
        return selection.toString()
      }

      /** Quote the current note or selection into the composer. */
      function quoteCurrent() {
        if (inputActions === undefined || typeof inputActions.insertQuote !== 'function') {
          notify(t('notice.quoteFailed'), 'error')
          return
        }
        const picked = pickQuoteText({
          editorText: editorSelection(),
          previewText: previewSelection(),
          content: live.current.content,
          limit: MAX_QUOTE_CHARS,
        })
        if (picked.error === 'empty') {
          notify(t('notice.quoteEmpty'), 'error')
          return
        }
        if (picked.error === 'limit') {
          notify(t('notice.quoteTooLong', { limit: MAX_QUOTE_CHARS.toLocaleString() }), 'error')
          return
        }
        const display = displayTitleOf(live.current.title, live.current.content) || t('untitled')
        const accepted = inputActions.insertQuote(picked.text, {
          label: display,
          title: t('quote.source'),
          detail: picked.source === 'whole'
            ? t('quote.whole', { count: picked.text.length })
            : t('quote.selection', { count: picked.text.length }),
          body: quotePreview(picked.text),
        })
        if (accepted === false) {
          notify(t('notice.quoteFailed'), 'error')
          return
        }
        notify(t('notice.quoted'), 'success')
      }

      /** Put a note-editing instruction into the composer at the caret. */
      function askHarness() {
        setMenuOpen(false)
        if (inputActions === undefined
          || typeof inputActions.insertText !== 'function'
          || typeof inputActions.captureInsertion !== 'function') {
          notify(t('notice.agentUnavailable'), 'error')
          return
        }
        const display = displayTitleOf(live.current.title, live.current.content) || t('untitled')
        const prefix = typeof draft === 'string' && draft.trim() !== '' ? '\n' : ''
        const text = `${prefix}${t('agent.prompt', { title: display, id: live.current.currentId ?? '' })}`
        let accepted = false
        try {
          accepted = inputActions.insertText(text, inputActions.captureInsertion())
        } catch {
          accepted = false
        }
        if (accepted === false) {
          notify(t('notice.agentUnavailable'), 'error')
          return
        }
        notify(t('notice.agentInserted'), 'success')
      }

      /**
       * Change the view mode and remember it.
       * @param next - the chosen view.
       */
      function chooseView(next) {
        setView(normalizeView(next))
      }

      /**
       * Track the editor content and arm autosave.
       * @param value - new Markdown source.
       */
      function onContentChange(value) {
        setContent(value)
        setChars(value.length)
        setDirty(true)
        setSaveState('dirty')
        scheduleSave()
      }

      /**
       * Track the title and arm autosave.
       * @param value - new title.
       */
      function onTitleChange(value) {
        setTitle(value)
        setDirty(true)
        setSaveState('dirty')
        scheduleSave()
      }

      // Keep the transport closures and the latest values reachable from
      // timers, intervals, and unmount cleanup without re-creating them.
      useEffect(() => {
        api.current = { refreshState, loadNote, flushSave, createNote, selectNote, deleteNote, exportNote }
        live.current = { status, currentId, title, content, savedVersion, dirty, notes }
      })

      // Initial load: restore the selection and let the Host guarantee one note.
      useEffect(() => {
        let cancelled = false
        setStatus('loading')
        setError(null)
        void (async () => {
          try {
            const state = await hostRequest('/state')
            if (cancelled) return
            setNotes(state.notes)
            setStatus('ready')
            const preferred = readSelected()
            let target = state.notes.find(row => row.id === preferred) ?? state.notes[0]
            if (target === undefined) {
              const ensured = await hostRequest('/ensure', {
                method: 'POST',
                headers: JSON_HEADERS,
                body: '{}',
              })
              if (cancelled) return
              const row = rowOf(ensured.note)
              setNotes([row])
              target = row
            }
            await api.current.loadNote(target.id)
          } catch (failure) {
            if (cancelled) return
            setError({
              message: messageOf(failure),
              code: typeof failure?.code === 'string' ? failure.code : null,
            })
            setStatus('error')
          }
        })()
        return () => { cancelled = true }
      }, [reloadToken])

      // Poll the Host while the tab is visible.
      useEffect(() => {
        if (!visible || status !== 'ready') return undefined
        let stopped = false
        const tick = async () => {
          if (stopped) return
          let state
          try {
            state = await hostRequest('/state')
          } catch {
            pollFailures.current += 1
            if (pollFailures.current >= 2) setBanner({ kind: 'service' })
            return
          }
          pollFailures.current = 0
          setBanner(current => (current !== null && current.kind === 'service' ? null : current))
          if (stopped) return
          setNotes(state.notes)
          const id = live.current.currentId
          if (id === null) return
          const row = state.notes.find(item => item.id === id)
          if (row === undefined) {
            setBanner({ kind: 'deleted' })
            return
          }
          if (row.updatedAt === live.current.savedVersion) return
          if (live.current.dirty) {
            setBanner({ kind: 'conflict', version: row.updatedAt })
            return
          }
          if (document.activeElement === editorRef.current) {
            setBanner({ kind: 'update' })
            return
          }
          try {
            await api.current.loadNote(id)
            notify(t('notice.synced'), 'success')
          } catch {
            // The next tick retries; a transient read failure is not worth a banner.
          }
        }
        const timer = window.setInterval(() => { void tick() }, POLL_MS)
        const onFocus = () => { void tick() }
        window.addEventListener('focus', onFocus)
        // Catch up immediately when the tab becomes visible or the note changes.
        void tick()
        return () => {
          stopped = true
          window.clearInterval(timer)
          window.removeEventListener('focus', onFocus)
        }
      }, [visible, status, currentId, reloadToken])

      // Measure the panel so the split can choose its axis.
      useEffect(() => {
        const element = rootRef.current
        if (element === null || typeof ResizeObserver !== 'function') return undefined
        const observer = new ResizeObserver((entries) => {
          const entry = entries[0]
          if (entry !== undefined) setWidth(entry.contentRect.width)
        })
        observer.observe(element)
        return () => observer.disconnect()
      }, [status])

      // Close the menu on an outside pointer gesture or Escape.
      useEffect(() => {
        if (!menuOpen) return undefined
        const onPointer = (event) => {
          const target = event.target
          if (menuRef.current !== null && menuRef.current.contains(target)) return
          if (menuButtonRef.current !== null && menuButtonRef.current.contains(target)) return
          setMenuOpen(false)
          setConfirmDeleteId(null)
        }
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          setMenuOpen(false)
          setConfirmDeleteId(null)
          if (menuButtonRef.current !== null) menuButtonRef.current.focus()
        }
        document.addEventListener('pointerdown', onPointer)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('pointerdown', onPointer)
          document.removeEventListener('keydown', onKey)
        }
      }, [menuOpen])

      // Move focus into the menu and walk its items with the arrow keys.
      useEffect(() => {
        if (!menuOpen) return undefined
        const menu = menuRef.current
        if (menu !== null) {
          const first = menu.querySelector('[role="menuitem"]')
          if (first !== null && typeof first.focus === 'function') first.focus()
        }
        const onKey = (event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          const element = menuRef.current
          if (element === null) return
          const items = [...element.querySelectorAll('[role="menuitem"]')]
          if (items.length === 0) return
          event.preventDefault()
          const index = items.indexOf(document.activeElement)
          const delta = event.key === 'ArrowDown' ? 1 : -1
          const next = (index + delta + items.length) % items.length
          items[next].focus()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [menuOpen])

      // A hidden tab or a different session must not leave the dialog floating.
      useEffect(() => {
        if (!visible && modalOpen) setModalOpen(false)
      }, [visible, modalOpen])

      // While the note dialog is open: lock the page, handle Escape, focus a row.
      useEffect(() => {
        if (!modalOpen) return undefined
        const body = document.body
        const previousOverflow = body === null ? '' : body.style.overflow
        if (body !== null) body.style.overflow = 'hidden'
        const frame = typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => {
            const dialog = modalRef.current
            const target = dialog === null ? null : dialog.querySelector('[data-current="true"]')
            if (target !== null && typeof target.focus === 'function') {
              target.focus()
              if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' })
            } else if (modalCloseRef.current !== null) {
              modalCloseRef.current.focus()
            }
          })
          : 0
        const onKey = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setModalOpen(false)
            setConfirmDeleteId(null)
            const button = listButtonRef.current
            if (button !== null) button.focus()
            return
          }
          if (event.key !== 'Tab') return
          const dialog = modalRef.current
          if (dialog === null) return
          const focusable = [...dialog.querySelectorAll('button:not([disabled]), [href], input, textarea, [tabindex]:not([tabindex="-1"])')]
          if (focusable.length === 0) return
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKey, true)
        return () => {
          if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
          document.removeEventListener('keydown', onKey, true)
          if (body !== null) body.style.overflow = previousOverflow
        }
      }, [modalOpen])

      // Let a transient notice expire.
      useEffect(() => {
        if (notice === null) return undefined
        const timer = window.setTimeout(() => setNotice(null), NOTICE_MS)
        return () => window.clearTimeout(timer)
      }, [notice])

      // Focus the editor when an entry point asked to open the notebook.
      useEffect(() => {
        const focus = () => {
          if (!editorFocus.consume()) return
          const attempt = (tries) => {
            const editor = editorRef.current
            if (editor !== null) {
              editor.focus()
              const end = editor.value.length
              try {
                editor.setSelectionRange(end, end)
              } catch {
                // A browser that refuses the range still got the focus.
              }
              return
            }
            if (tries > 0) window.setTimeout(() => attempt(tries - 1), 80)
          }
          // Let the Sidebar finish focusing its pane first.
          window.setTimeout(() => attempt(4), 30)
        }
        editorFocus.listeners.add(focus)
        focus()
        return () => { editorFocus.listeners.delete(focus) }
      }, [])

      // Flush a pending edit when the panel goes away.
      useEffect(() => () => {
        if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
        if (!live.current.dirty || live.current.currentId === null) return
        try {
          void fetch(new URL(`${ROUTE}/update`, window.location.href), {
            method: 'POST',
            headers: { ...GUARD, ...JSON_HEADERS },
            body: JSON.stringify({
              id: live.current.currentId,
              title: live.current.title,
              content: live.current.content,
              expectedUpdatedAt: live.current.savedVersion,
            }),
            keepalive: true,
            credentials: 'same-origin',
          })
        } catch {
          // The pending edit is best effort once the panel is unmounted.
        }
      }, [])

      /**
       * Handle the editor's local shortcuts.
       * @param event - keyboard event.
       */
      function onEditorKeyDown(event) {
        if (event.key === 'Tab' && event.shiftKey === false && event.altKey === false && event.ctrlKey === false && event.metaKey === false) {
          event.preventDefault()
          const editor = event.currentTarget
          const start = editor.selectionStart
          const end = editor.selectionEnd
          const next = `${editor.value.slice(0, start)}  ${editor.value.slice(end)}`
          onContentChange(next)
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              if (editorRef.current !== null) editorRef.current.setSelectionRange(start + 2, start + 2)
            })
          }
          return
        }
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault()
          void api.current.exportNote('md')
        }
      }

      const tone = notice === null ? 'info' : notice.tone
      const statusText = notice !== null
        ? notice.text
        : saveState === 'saving'
          ? t('status.saving')
          : saveState === 'dirty'
            ? t('status.dirty')
            : saveState === 'error'
              ? t('status.error')
              : t('status.saved')
      const showChars = width === 0 || width >= 340
      const direction = splitDirection(width)

      /**
       * Render one toolbar icon button.
       * @param name - glyph name.
       * @param label - accessible label.
       * @param onClick - click handler.
       * @param options - pressed/disabled/menu flags.
       * @returns the button.
       */
      function iconButton(name, label, onClick, options) {
        const conf = options ?? {}
        const props = {
          type: 'button',
          className: 'dsh-notes-icon',
          title: label,
          'aria-label': label,
          onClick,
        }
        if (conf.pressed !== undefined) props['aria-pressed'] = conf.pressed
        if (conf.disabled === true) props.disabled = true
        if (conf.menu === true) {
          props['aria-haspopup'] = 'menu'
          props['aria-expanded'] = menuOpen
        }
        if (conf.keepFocus === true) props.onMouseDown = event => event.preventDefault()
        if (conf.ref !== undefined) props.ref = conf.ref
        return h('button', props, h(ToolbarGlyph, { name }))
      }

      /** Render the current banner, if any. */
      function renderBanner() {
        if (banner === null) return null
        const version = Number.isFinite(banner.version) ? banner.version : undefined
        const buttons = []
        if (banner.kind === 'conflict') {
          buttons.push(h('button', {
            key: 'load',
            type: 'button',
            className: 'dsh-notes-action',
            onClick: () => { void reloadCurrent() },
          }, t('banner.loadRemote')))
          if (version !== undefined) {
            buttons.push(h('button', {
              key: 'overwrite',
              type: 'button',
              className: 'dsh-notes-action',
              onClick: () => { void flushSave(version) },
            }, t('banner.overwrite')))
          }
        } else if (banner.kind === 'update') {
          buttons.push(h('button', {
            key: 'reload',
            type: 'button',
            className: 'dsh-notes-action',
            onClick: () => { void reloadCurrent() },
          }, t('banner.reload')))
        } else if (banner.kind === 'deleted') {
          buttons.push(h('button', {
            key: 'save-as',
            type: 'button',
            className: 'dsh-notes-action',
            onClick: () => { void saveAsNewNote() },
          }, t('banner.saveAs')))
          buttons.push(h('button', {
            key: 'new',
            type: 'button',
            className: 'dsh-notes-action',
            onClick: () => { void createNote() },
          }, t('banner.newNote')))
        } else if (banner.kind === 'service') {
          buttons.push(h('button', {
            key: 'retry',
            type: 'button',
            className: 'dsh-notes-action',
            onClick: () => setReloadToken(value => value + 1),
          }, t('banner.retry')))
        }
        const copy = {
          conflict: ['banner.conflict', 'banner.conflictDetail'],
          update: ['banner.update', 'banner.updateDetail'],
          deleted: ['banner.deleted', 'banner.deletedDetail'],
          service: ['banner.service', 'banner.serviceDetail'],
        }[banner.kind] ?? ['banner.update', 'banner.updateDetail']
        return h(
          'div',
          { className: 'dsh-notes-banner', 'data-kind': 'warn', role: 'status' },
          h('span', { className: 'dsh-notes-banner-title' }, t(copy[0])),
          h('span', { className: 'dsh-notes-banner-detail' }, t(copy[1])),
          ...buttons,
        )
      }

      /** Close the note dialog and return focus to the toolbar trigger. */
      function closeModal() {
        setModalOpen(false)
        setConfirmDeleteId(null)
        const button = listButtonRef.current
        if (button !== null) button.focus()
      }

      /** Render the note dialog: pick a note, create one, or delete one. */
      function renderModal() {
        if (!modalOpen) return null
        const rows = notes.map((row) => {
          const active = row.id === currentId
          const display = row.display === '' ? t('untitled') : row.display
          const confirming = confirmDeleteId === row.id
          return h(
            'li',
            { key: row.id, className: 'dsh-notes-modal-row', 'data-active': active },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-notes-modal-item',
                'data-current': active ? 'true' : undefined,
                'aria-current': active ? 'true' : undefined,
                title: active ? t('modal.current') : undefined,
                onClick: () => { void selectNote(row.id) },
              },
              h('span', { className: 'dsh-notes-modal-item-title' }, display),
              h(
                'span',
                { className: 'dsh-notes-modal-item-meta' },
                `${relativeTime(row.updatedAt, t)} · ${t('status.chars', { count: row.chars })}`,
              ),
            ),
            active ? h('span', { className: 'dsh-notes-modal-check', 'aria-hidden': true }, h(ToolbarGlyph, { name: 'check', size: 14 })) : null,
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-notes-modal-delete',
                'data-confirm': confirming ? 'true' : 'false',
                title: confirming ? t('modal.deleteHint') : t('modal.delete', { title: display }),
                'aria-label': confirming ? t('modal.confirmDelete') : t('modal.delete', { title: display }),
                onClick: () => {
                  if (!confirming) {
                    setConfirmDeleteId(row.id)
                    return
                  }
                  void deleteNote(row.id)
                },
              },
              confirming ? t('modal.confirmDelete') : h(ToolbarGlyph, { name: 'trash', size: 15 }),
            ),
          )
        })
        return createPortal(
          h(
            'div',
            {
              className: 'dsh-notes-mask',
              onMouseDown: (event) => {
                if (event.target === event.currentTarget) closeModal()
              },
            },
            h(
              'div',
              {
                className: 'dsh-notes-modal',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-labelledby': 'dsh-notes-modal-title',
                ref: modalRef,
              },
              h(
                'div',
                { className: 'dsh-notes-modal-head' },
                h('h2', { id: 'dsh-notes-modal-title', className: 'dsh-notes-modal-title' }, t('modal.title')),
                h('span', { className: 'dsh-notes-modal-count' }, String(notes.length)),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-notes-modal-new',
                    onClick: () => { void createNote() },
                  },
                  h(ToolbarGlyph, { name: 'plus', size: 13 }),
                  t('modal.new'),
                ),
                h(
                  'button',
                  {
                    ref: modalCloseRef,
                    type: 'button',
                    className: 'dsh-notes-modal-close',
                    'aria-label': t('modal.close'),
                    title: t('modal.close'),
                    onClick: closeModal,
                  },
                  h(ToolbarGlyph, { name: 'close', size: 15 }),
                ),
              ),
              notice === null
                ? null
                : h('div', {
                  className: 'dsh-notes-modal-notice',
                  'data-tone': notice.tone,
                  role: 'status',
                }, notice.text),
              notes.length === 0
                ? h(
                  'div',
                  { className: 'dsh-notes-modal-empty' },
                  h('div', { className: 'dsh-notes-modal-empty-title' }, t('modal.empty')),
                  h('div', { className: 'dsh-notes-modal-empty-hint' }, t('modal.emptyHint')),
                )
                : h('ul', { className: 'dsh-notes-modal-list' }, rows),
            ),
          ),
          document.body,
        )
      }

      /** Render the overflow menu. */
      function renderMenu() {
        if (!menuOpen) return null
        const folder = readFolder()
        const items = []
        items.push(h('button', {
          key: 'saveMd',
          type: 'button',
          role: 'menuitem',
          className: 'dsh-notes-menu-item',
          onClick: () => { void exportNote('md') },
        }, t('menu.saveMd')))
        items.push(h('button', {
          key: 'saveTxt',
          type: 'button',
          role: 'menuitem',
          className: 'dsh-notes-menu-item',
          onClick: () => { void exportNote('txt') },
        }, t('menu.saveTxt')))
        items.push(h('button', {
          key: 'folder',
          type: 'button',
          role: 'menuitem',
          className: 'dsh-notes-menu-item',
          onClick: () => { void pickFolder() },
        }, t('menu.changeFolder')))
        items.push(h('div', { key: 'sep1', className: 'dsh-notes-menu-sep', role: 'separator' }))
        items.push(h('button', {
          key: 'agent',
          type: 'button',
          role: 'menuitem',
          className: 'dsh-notes-menu-item',
          onClick: askHarness,
        }, t('menu.agent')))
        items.push(h('div', {
          key: 'note',
          className: 'dsh-notes-menu-note',
          title: folder ?? t('menu.defaultFolder'),
        }, t('menu.folder', { path: folder ?? t('menu.defaultFolder') })))
        return h(
          'div',
          { className: 'dsh-notes-menu', role: 'menu', ref: menuRef },
          ...items,
        )
      }

      if (status === 'loading') {
        return h(
          'div',
          { className: 'dsh-notes-root', ref: rootRef },
          h('div', { className: 'dsh-notes-center' }, h('div', { className: 'dsh-notes-spin' }), t('loading')),
        )
      }

      if (status === 'error') {
        const transportFailure = error !== null && (error.code === 'network' || error.code === 'backend')
        return h(
          'div',
          { className: 'dsh-notes-root', ref: rootRef },
          h(
            'div',
            { className: 'dsh-notes-center' },
            h('div', { className: 'dsh-notes-center-title' }, t(transportFailure ? 'banner.service' : 'error.title')),
            transportFailure ? h('div', { className: 'dsh-notes-center-hint' }, t('banner.serviceDetail')) : null,
            error === null ? null : h('div', { className: 'dsh-notes-center-hint' }, error.message),
            h('button', {
              type: 'button',
              className: 'dsh-notes-action',
              onClick: () => setReloadToken(value => value + 1),
            }, t('error.retry')),
          ),
        )
      }

      if (notes.length === 0) {
        return h(
          'div',
          { className: 'dsh-notes-root', ref: rootRef },
          renderBanner(),
          h(
            'div',
            { className: 'dsh-notes-center' },
            h('div', { className: 'dsh-notes-center-title' }, t('empty.title')),
            h('div', { className: 'dsh-notes-center-hint' }, t('empty.hint')),
            h('button', {
              type: 'button',
              className: 'dsh-notes-action',
              onClick: () => { void createNote() },
            }, t('empty.new')),
          ),
        )
      }

      return h(
        'div',
        { className: 'dsh-notes-root', ref: rootRef },
        h('span', {
          className: 'dsh-notes-sr',
          role: 'status',
          'aria-live': 'polite',
        }, notice === null ? '' : notice.text),
        h(
          'div',
          { className: 'dsh-notes-toolbar' },
          iconButton('list', t('toolbar.list'), () => {
            setModalOpen(true)
            setConfirmDeleteId(null)
          }, { pressed: modalOpen, ref: listButtonRef }),
          h('input', {
            className: 'dsh-notes-title',
            value: title,
            placeholder: t('toolbar.titlePlaceholder'),
            'aria-label': t('toolbar.titlePlaceholder'),
            spellCheck: false,
            onChange: event => onTitleChange(event.target.value),
            onBlur: () => { void flushSave() },
          }),
          iconButton('quote', t('toolbar.quote'), quoteCurrent, { keepFocus: true }),
          iconButton('save', t('toolbar.save'), () => { void exportNote('md') }, { disabled: currentId === null }),
          iconButton('more', t('toolbar.more'), () => {
            setMenuOpen(value => !value)
            setConfirmDeleteId(null)
          }, { menu: true, ref: menuButtonRef }),
        ),
        h(
          'div',
          { className: 'dsh-notes-subbar' },
          h(
            'div',
            { className: 'dsh-notes-views', role: 'group', 'aria-label': t('view.label') },
            VIEWS.map(entry => h('button', {
              key: entry,
              type: 'button',
              className: 'dsh-notes-view',
              'aria-pressed': view === entry,
              onClick: () => chooseView(entry),
            }, t(`view.${entry}`))),
          ),
          h(
            'span',
            { className: 'dsh-notes-status', 'data-tone': tone, title: notice !== null ? notice.text : undefined },
            statusText,
            showChars && notice === null ? ` · ${t('status.chars', { count: chars })}` : null,
          ),
        ),
        renderBanner(),
        view === 'preview'
          ? h(
            'div',
            { className: 'dsh-notes-body' },
            h(
              'div',
              { className: 'dsh-notes-pane', ref: previewRef },
              h('div', { className: 'dsh-notes-preview' }, h(MarkdownView, { source: content, t })),
            ),
          )
          : view === 'edit'
            ? h(
              'div',
              { className: 'dsh-notes-body' },
              h(
                'div',
                { className: 'dsh-notes-pane' },
                h('textarea', {
                  ref: editorRef,
                  className: 'dsh-notes-editor',
                  value: content,
                  placeholder: t('editor.placeholder'),
                  'aria-label': t('editor.label'),
                  spellCheck: false,
                  onChange: event => onContentChange(event.target.value),
                  onKeyDown: onEditorKeyDown,
                }),
              ),
            )
            : h(
              'div',
              { className: `dsh-notes-body dsh-notes-split-${direction}` },
              h(
                'div',
                { className: 'dsh-notes-pane' },
                h('textarea', {
                  ref: editorRef,
                  className: 'dsh-notes-editor',
                  value: content,
                  placeholder: t('editor.placeholder'),
                  'aria-label': t('editor.label'),
                  spellCheck: false,
                  onChange: event => onContentChange(event.target.value),
                  onKeyDown: onEditorKeyDown,
                }),
              ),
              h(
                'div',
                { className: 'dsh-notes-pane', ref: previewRef },
                h('div', { className: 'dsh-notes-preview' }, h(MarkdownView, { source: content, t })),
              ),
            ),
        renderModal(),
        renderMenu(),
      )
    }

    // ── error boundary ──────────────────────────────────────────────────────

    /**
     * Keep one render failure inside the panel instead of blanking the slot.
     */
    class NotesBoundary extends React.Component {
      /** @param props - React props. */
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }

      /**
       * Capture a descendant render failure.
       * @returns the next state.
       */
      static getDerivedStateFromError() {
        return { failed: true }
      }

      /**
       * Render the fallback, or the panel.
       * @returns the subtree.
       */
      render() {
        if (this.state.failed) {
          return h('div', { className: 'dsh-notes-root' }, h(
            'div',
            { className: 'dsh-notes-center' },
            h('div', { className: 'dsh-notes-center-title' }, this.props.t('error.title')),
            h('button', {
              type: 'button',
              className: 'dsh-notes-action',
              onClick: () => this.setState({ failed: false }),
            }, this.props.t('error.retry')),
          ))
        }
        return this.props.children
      }
    }

    // ── plugin ──────────────────────────────────────────────────────────────

    /**
     * Register the notebook's seats, command, shortcut, and stylesheet.
     * @param ctx - Client root context.
     */
    function apply(ctx) {
      const t = ctx.locale.bind(NS)

      /** Open the notebook tab in the on-screen Session's Sidebar. */
      const openNotesTab = () => {
        const sidebar = ctx.get('sidebarRight')
        if (sidebar === undefined) return
        try {
          sidebar.openTab(TAB_KIND)
          editorFocus.request()
        } catch (error) {
          console.warn('[dsh-notes] could not open the notes tab', error)
        }
      }

      ctx.effect(() => ctx.locale.register(NS, dictionaries), 'dsh-notes: copy')
      ctx.effect(() => {
        const element = document.createElement('style')
        element.setAttribute('data-dsh-notes', '')
        element.textContent = STYLE
        document.head.appendChild(element)
        return () => { element.remove() }
      }, 'dsh-notes: stylesheet')

      // The right Sidebar owns the tab registry and the seat it renders into.
      // Wait for both services so an older Harness simply has no notes entry
      // instead of a command that cannot open anything.
      ctx.inject(['sidebarRight', 'sidebarRightTabs'], (sub) => {
        const tabCopy = sub.locale.bind(NS)
        sub.effect(() => sub.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          priority: 'extension',
          keepMounted: true,
          title: () => tabCopy('tab.title'),
          guide: [{
            id: 'notes',
            order: 40,
            title: () => tabCopy('guide.title'),
            description: () => tabCopy('guide.description'),
            icon: NotesGlyph,
          }],
        }), 'dsh-notes: tab type')

        sub.effect(() => sub.slots.inject('sidebar.right.pane.tab', () => sub.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          locale: NS,
        }, slotProps => h(
          NotesBoundary,
          { t: typeof slotProps.t === 'function' ? slotProps.t : tabCopy },
          h(NotesBody, {
            ...slotProps,
            appCtx: sub,
            fallbackT: tabCopy,
          }),
        ))), 'dsh-notes: tab body')
      })

      // Without the right Sidebar the command could not open anything, so it
      // exists exactly as long as the service that opens the panel does.
      ctx.inject(['sidebarRight'], (sub) => {
        sub.effect(() => sub.commandUi.register({
          name: 'notes',
          label: () => t('command.title'),
          description: () => t('command.description'),
          icon: NotesGlyph,
          available: () => true,
          ui: {
            kind: 'action',
            run: () => { openNotesTab() },
          },
        }), 'dsh-notes: command')
      })

      ctx.inject(['shortcuts'], (sub) => {
        sub.effect(() => sub.shortcuts.register({
          id: 'notes.open',
          label: () => t('shortcut.open'),
          aliases: ['note', 'notes', 'notebook', '笔记'],
          defaults: {
            'desktop:macos': { code: 'KeyN', modifiers: ['primary', 'alt'] },
            'desktop:windows': { code: 'KeyN', modifiers: ['primary', 'alt'] },
            'desktop:linux': { code: 'KeyN', modifiers: ['primary', 'alt'] },
            'web:macos': { code: 'KeyN', modifiers: ['primary', 'alt'] },
            'web:windows': { code: 'KeyN', modifiers: ['primary', 'alt'] },
          },
          regions: ['page', 'editable', 'terminal'],
          modals: [],
          resolve: ({ target }) => {
            const sidebar = ctx.get('sidebarRight')
            const captured = sidebar === undefined || typeof sidebar.commandTarget !== 'function'
              ? undefined
              : sidebar.commandTarget(target ?? null)
            if (captured === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
            return { status: 'handled', run: () => { openNotesTab() } }
          },
        }), 'dsh-notes: shortcut')
      })
    }

    const plugin = {
      inject: ['slots', 'locale', 'commandUi'],
      apply,
    }

    if (globalThis.__DSH_NOTES_TEST__ === true) {
      plugin.__test__ = {
        NS,
        TAB_ID,
        TAB_KIND,
        ROUTE,
        VIEWS,
        MAX_QUOTE_CHARS,
        dictionaries,
        parseMarkdown,
        parseInline,
        pickQuoteText,
        splitDirection,
        normalizeView,
        displayTitleOf,
        relativeTime,
        safeHref,
        quotePreview,
      }
    }

    return plugin
  },
})
