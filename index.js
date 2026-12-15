/**
 * dsh-notes — Host half.
 *
 * One notebook document on disk, one `notes` tool for the model, and a small
 * same-origin HTTP API for the browser panel. All three share one store, so the
 * user typing in the Sidebar and the model editing through the tool can never
 * disagree about which version of a note is current: every mutation is queued
 * and every update may carry the version it was based on.
 *
 * Imports only Node built-ins: a user bundle resolves modules from the profile,
 * where Harness packages are not installed.
 *
 * @module dsh-notes
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

/** Same-origin route prefix owned by this plugin. */
const ROUTE_PREFIX = '/dsh-notes'
/** Required guard header; a cross-site page cannot set it without a preflight. */
const GUARD_HEADER = 'x-dsh-notes'
const GUARD_VALUE = '1'
/** Largest accepted request body: one note plus JSON framing. */
const MAX_BODY_BYTES = 1024 * 1024
/** Document schema version written to disk. */
const DOC_VERSION = 1
/** Note id prefix. */
const NOTE_PREFIX = 'n_'
/** Longest explicit title accepted from the UI or the model. */
const MAX_TITLE_CHARS = 200
/** Longest derived title shown in the list and used for a file name. */
const DISPLAY_TITLE_CHARS = 60
/** Longest file name stem produced from a title. */
const MAX_FILENAME_CHARS = 60
/** Accepted export formats and their extensions. */
const EXPORT_EXTENSIONS = { md: 'md', txt: 'txt' }
/** Default resource limits; overridable through the plugin row's config. */
const DEFAULTS = Object.freeze({
  maxNotes: 500,
  maxNoteChars: 100000,
  maxFileBytes: 4 * 1024 * 1024,
})
/** Config keys this plugin understands. */
const CONFIG_KEYS = ['file', 'exportDir', 'maxNotes', 'maxNoteChars', 'maxFileBytes']
/** HTTP status per failure code. */
const STATUS_BY_CODE = Object.freeze({
  invalid: 400,
  forbidden: 403,
  'not-found': 404,
  conflict: 409,
  'too-many-notes': 409,
  'too-large': 413,
  'too-long': 413,
})

/**
 * Build one failure with a stable code the route layer maps to a status.
 * @param code - stable failure code.
 * @param message - human-readable reason.
 * @returns the failure to throw.
 */
function failure(code, message) {
  const error = new Error(message)
  error.code = code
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
 * Resolve the Harness home the same way the other local plugins do.
 * @returns the configured DSH home, otherwise `~/.dsh`.
 */
export function dshHome() {
  const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return configured === '' ? join(homedir(), '.dsh') : configured
}

/**
 * Validate and normalize this plugin's row config.
 * @param raw - config handed to `apply`, or undefined.
 * @returns the complete resolved config.
 * @throws when a key is unknown or a value has the wrong type.
 */
export function resolveConfig(raw) {
  const config = raw ?? {}
  if (typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('dsh-notes config must be an object')
  }
  const unknown = Object.keys(config).filter(key => !CONFIG_KEYS.includes(key))
  if (unknown.length > 0) {
    throw new Error(`dsh-notes config has unknown key(s) ${unknown.join(', ')} — known keys are ${CONFIG_KEYS.join(', ')}`)
  }
  const fallbackFile = join(dshHome(), 'notes', 'notes.json')
  const file = absolutePath(config.file) ?? fallbackFile
  const exportDir = absolutePath(config.exportDir) ?? join(homedir(), 'Downloads')
  return {
    file,
    exportDir,
    maxNotes: positiveInteger(config.maxNotes) ?? DEFAULTS.maxNotes,
    maxNoteChars: positiveInteger(config.maxNoteChars) ?? DEFAULTS.maxNoteChars,
    maxFileBytes: positiveInteger(config.maxFileBytes) ?? DEFAULTS.maxFileBytes,
  }
}

/**
 * Read one optional absolute path config value.
 * @param value - raw config value.
 * @returns the trimmed absolute path, or undefined.
 */
function absolutePath(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Read one optional positive integer config value.
 * @param value - raw config value.
 * @returns the integer, or undefined.
 */
function positiveInteger(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const rounded = Math.floor(value)
  return rounded > 0 ? rounded : undefined
}

// ── document ───────────────────────────────────────────────────────────────

/**
 * A brand-new, empty document.
 * @returns the document value.
 */
export function emptyDocument() {
  return { version: DOC_VERSION, updatedAt: 0, notes: [] }
}

/**
 * Normalize one parsed document, dropping entries this plugin cannot use.
 * @param value - parsed JSON.
 * @returns a complete document; anything unexpected reads as empty.
 */
export function parseDocument(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return emptyDocument()
  const notes = []
  const seen = new Set()
  const list = Array.isArray(value.notes) ? value.notes : []
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    if (typeof entry.id !== 'string' || entry.id === '' || seen.has(entry.id)) continue
    if (typeof entry.content !== 'string') continue
    const createdAt = Number.isFinite(entry.createdAt) ? entry.createdAt : 0
    const updatedAt = Number.isFinite(entry.updatedAt) ? entry.updatedAt : createdAt
    const exported = entry.exports !== null && typeof entry.exports === 'object' && !Array.isArray(entry.exports)
      ? entry.exports
      : {}
    seen.add(entry.id)
    notes.push({
      id: entry.id,
      title: typeof entry.title === 'string' ? entry.title.slice(0, MAX_TITLE_CHARS) : '',
      content: entry.content,
      createdAt,
      updatedAt,
      exports: {
        ...(typeof exported.md === 'string' ? { md: exported.md } : {}),
        ...(typeof exported.txt === 'string' ? { txt: exported.txt } : {}),
      },
    })
  }
  notes.sort((left, right) => right.updatedAt - left.updatedAt)
  return {
    version: DOC_VERSION,
    updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : (notes[0]?.updatedAt ?? 0),
    notes,
  }
}

/**
 * Deep-copy one document so a mutation never edits the committed value.
 * @param document - current document.
 * @returns an independent copy.
 */
function cloneDocument(document) {
  return {
    version: DOC_VERSION,
    updatedAt: document.updatedAt,
    notes: document.notes.map(note => ({
      id: note.id,
      title: note.title,
      content: note.content,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      exports: { ...note.exports },
    })),
  }
}

/**
 * Copy one note for a caller that may hold it across requests.
 * @param note - stored note.
 * @returns an independent copy.
 */
function cloneNote(note) {
  return {
    id: note.id,
    title: note.title,
    content: note.content,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    exports: { ...note.exports },
  }
}

/**
 * The list row for one note: metadata only, never the whole content.
 * @param note - stored note.
 * @returns the row the browser list renders.
 */
function toRow(note) {
  return {
    id: note.id,
    title: note.title,
    display: deriveDisplayTitle(note.title, note.content),
    chars: note.content.length,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  }
}

/**
 * Derive a human title from the explicit title or the note's first content line.
 * @param title - explicit title, possibly empty.
 * @param content - Markdown content.
 * @returns the display title, or an empty string for an empty note.
 */
export function deriveDisplayTitle(title, content) {
  const explicit = typeof title === 'string' ? title.trim() : ''
  if (explicit !== '') return explicit
  const lines = String(content ?? '').split('\n')
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    const heading = /^#{1,6}\s+(.+)$/u.exec(trimmed)
    let text = heading === null ? trimmed : heading[1]
    text = stripInlineMarkers(text).trim()
    if (text !== '') return text.slice(0, DISPLAY_TITLE_CHARS)
  }
  return ''
}

/**
 * Remove the inline Markdown markers a derived title should not show.
 * @param text - one content line.
 * @returns the visible text.
 */
function stripInlineMarkers(text) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/`([^`]*)`/gu, '$1')
    .replace(/[*_~]+/gu, '')
    .replace(/^[-+*]\s+/u, '')
    .replace(/^\[[ xX]\]\s+/u, '')
    .replace(/^\d+[.)]\s+/u, '')
}

/**
 * Turn a display title into a portable file-name stem.
 * @param name - display title.
 * @returns the sanitized stem, or an empty string when nothing usable remains.
 */
export function sanitizeFileName(name) {
  const replaced = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\s*-\s*(?=-)/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^[.\s-]+|[.\s-]+$/gu, '')
    .slice(0, MAX_FILENAME_CHARS)
    .trim()
    .replace(/[.\s-]+$/u, '')
  return replaced
}

/**
 * Build the fallback file name stem for an untitled note.
 * @param now - milliseconds since the epoch.
 * @returns a portable stem such as `note-20261203-2204`.
 */
export function fallbackFileName(now) {
  const date = new Date(now)
  const pad = value => String(value).padStart(2, '0')
  return `note-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}`
}

/**
 * Render one inline Markdown line as plain text.
 * @param text - inline Markdown.
 * @returns the visible text, with link targets kept beside their labels.
 */
function inlineToPlainText(text) {
  return text
    .replace(/!\[([^\]]*)\]\(([^)\s]*)[^)]*\)/gu, '$1')
    .replace(/\[([^\]]*)\]\(([^)\s]*)[^)]*\)/gu, (match, label, href) => (
      href === '' || href === label ? label : `${label} (${href})`
    ))
    .replace(/`([^`]*)`/gu, '$1')
    .replace(/[*_~]/gu, '')
    .replace(/\\([\\`*_[\]{}()#+\-.!>~|])/gu, '$1')
}

/**
 * Convert a note's Markdown source into a readable plain-text export.
 *
 * This is a deliberate subset of the preview renderer: headings keep their text
 * with an underline for the first two levels, lists keep bullets and numbers,
 * fenced code is indented, links carry their target, and tables become tabs.
 *
 * @param source - Markdown source.
 * @returns plain text ending in a newline.
 */
export function markdownToPlainText(source) {
  const lines = String(source ?? '').replace(/\r\n?/gu, '\n').replace(/\t/gu, '    ').split('\n')
  const out = []
  let fence = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/u.exec(line)
    if (fenceMatch !== null) {
      if (fence === null) {
        fence = fenceMatch[1][0]
        if (out.length > 0 && out[out.length - 1] !== '') out.push('')
      } else if (fenceMatch[1][0] === fence) {
        fence = null
        out.push('')
      } else {
        out.push(`    ${line}`)
      }
      continue
    }
    if (fence !== null) {
      out.push(line === '' ? '' : `    ${line}`)
      continue
    }
    if (/^\s*$/u.test(line)) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('')
      continue
    }
    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/u.exec(line)
    if (heading !== null) {
      const text = inlineToPlainText(heading[2])
      out.push(text)
      if (heading[1].length === 1) out.push('='.repeat(Math.min(Math.max(text.length, 3), 72)))
      if (heading[1].length === 2) out.push('-'.repeat(Math.min(Math.max(text.length, 3), 72)))
      out.push('')
      continue
    }
    if (/^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/u.test(line)) {
      out.push('-----')
      out.push('')
      continue
    }
    const quote = /^ {0,3}>\s?(.*)$/u.exec(line)
    if (quote !== null) {
      out.push(`> ${inlineToPlainText(quote[1])}`)
      continue
    }
    const item = /^(\s*)([-+*]|\d{1,9}[.)])\s+(.*)$/u.exec(line)
    if (item !== null) {
      const ordered = /\d/u.test(item[2])
      const task = /^\[([ xX])\]\s+(.*)$/u.exec(item[3])
      const text = task === null ? item[3] : `${task[1].toLowerCase() === 'x' ? '[x]' : '[ ]'} ${task[2]}`
      out.push(`${item[1]}${ordered ? `${item[2]} ` : '- '}${inlineToPlainText(text)}`)
      continue
    }
    const next = lines[index + 1]
    const delimiter = next !== undefined && /^ {0,3}\|?[\s:|-]*\|[\s:|-]*$/u.test(next)
      && /-/.test(next)
    if (line.includes('|') && delimiter) {
      const header = tableCells(line)
      out.push(header.map(inlineToPlainText).join('\t'))
      let cursor = index + 2
      while (cursor < lines.length && lines[cursor].includes('|') && !/^\s*$/u.test(lines[cursor])) {
        out.push(tableCells(lines[cursor]).map(inlineToPlainText).join('\t'))
        cursor += 1
      }
      out.push('')
      index = cursor - 1
      continue
    }
    out.push(inlineToPlainText(line))
  }
  const joined = out.join('\n').replace(/\n{3,}/gu, '\n\n').trim()
  return joined === '' ? '' : `${joined}\n`
}

/**
 * Split one GFM table row into trimmed cells.
 * @param line - one table source line.
 * @returns the cell strings.
 */
function tableCells(line) {
  const trimmed = line.trim().replace(/^\|/u, '').replace(/\|$/u, '')
  return trimmed.split('|').map(cell => cell.trim())
}

// ── HTTP helpers ───────────────────────────────────────────────────────────

/**
 * Read one request header as a single string.
 * @param req - incoming request.
 * @param name - lower-case header name.
 * @returns the header value, or undefined when absent.
 */
function header(req, name) {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

/**
 * Admit only this page's own calls.
 * @param req - incoming request.
 * @returns a refusal reason, or undefined when admitted.
 */
export function refuse(req) {
  if (header(req, GUARD_HEADER) !== GUARD_VALUE) return 'missing plugin header'
  const origin = header(req, 'origin')
  if (origin !== undefined && origin !== '' && origin !== 'null') {
    let host
    try {
      host = new URL(origin).host
    } catch {
      return 'untrusted origin'
    }
    if (host !== header(req, 'host')) return 'untrusted origin'
  }
  if (header(req, 'sec-fetch-site') === 'cross-site') return 'untrusted origin'
  return undefined
}

/**
 * Answer one JSON response with no caching.
 * @param res - the response under this route's ownership.
 * @param status - HTTP status code.
 * @param payload - JSON-serializable body.
 */
function json(res, status, payload) {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

/**
 * Run one route body, answering a mapped failure when it throws.
 * @param res - the response under this route's ownership.
 * @param work - route handler.
 */
function guarded(res, work) {
  work().catch((error) => {
    if (res.writableEnded || res.destroyed) return
    const code = typeof error?.code === 'string' ? error.code : 'internal'
    json(res, STATUS_BY_CODE[code] ?? 500, { ok: false, code, message: messageOf(error) })
  })
}

/**
 * Read a request body up to a byte ceiling.
 * @param req - incoming request stream.
 * @param limit - maximum accepted bytes.
 * @returns the buffered body, or a too-large marker once the ceiling passes.
 */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        settled = true
        resolve({ tooLarge: true })
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      resolve({ tooLarge: false, body: Buffer.concat(chunks) })
    })
    const stop = (message) => {
      if (settled) return
      settled = true
      reject(new Error(message))
    }
    req.on('error', error => stop(messageOf(error)))
    req.on('aborted', () => stop('request aborted'))
    req.on('close', () => stop('request closed before the body ended'))
  })
}

/**
 * Read one JSON object request body.
 * @param req - incoming request.
 * @returns the parsed object, or an empty object for an empty body.
 */
async function readJson(req) {
  const type = (header(req, 'content-type') ?? '').toLowerCase()
  if (!type.includes('application/json')) throw failure('invalid', 'content-type must be application/json')
  const result = await readBody(req, MAX_BODY_BYTES)
  if (result.tooLarge) throw failure('too-large', `the request body is limited to ${MAX_BODY_BYTES} bytes`)
  if (result.body.length === 0) return {}
  let parsed
  try {
    parsed = JSON.parse(result.body.toString('utf8'))
  } catch {
    throw failure('invalid', 'the request body is not valid JSON')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw failure('invalid', 'the request body must be a JSON object')
  }
  return parsed
}

// ── store ──────────────────────────────────────────────────────────────────

/**
 * Read and normalize the document, quarantining a corrupt file.
 * @param file - document path.
 * @returns the document and the quarantine path, if any.
 */
async function readDocument(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { document: emptyDocument(), quarantined: null }
    throw error
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = undefined
  }
  if (parsed === undefined) {
    const target = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/gu, '-')}`
    try {
      await rename(file, target)
    } catch {
      // A quarantine that fails leaves the unreadable file alone; nothing is overwritten.
    }
    return { document: emptyDocument(), quarantined: target }
  }
  return { document: parseDocument(parsed), quarantined: null }
}

/**
 * Check whether a path names an existing file.
 * @param path - absolute path.
 * @returns whether it exists.
 */
async function fileExists(path) {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

/**
 * Create the notebook store shared by the tool and the browser routes.
 *
 * The document is loaded lazily on the first operation, every mutation is
 * serialized through one promise chain, and each successful mutation is
 * published atomically (temp file then rename).
 *
 * @param options - resolved file path, export directory, and resource limits.
 * @returns the store face.
 */
export function createNotesStore(options) {
  const { file, exportDir, maxNotes, maxNoteChars, maxFileBytes } = options
  /** The committed document, once loaded. */
  let document = null
  /** The in-flight load, shared by concurrent callers. */
  let loading = null
  /** Every mutation runs after the previous one settled. */
  let chain = Promise.resolve()
  /** Last timestamp handed out, so two writes in one millisecond stay ordered. */
  let lastStamp = 0

  const stamp = () => {
    const now = Date.now()
    lastStamp = Math.max(now, lastStamp + 1)
    return lastStamp
  }

  /**
   * Serialize one mutation behind the previous one.
   * @param work - the mutation body.
   * @returns its result.
   */
  const serialized = (work) => {
    const run = chain.then(work)
    chain = run.catch(() => {})
    return run
  }

  /**
   * Load the document once.
   * @returns the committed document.
   */
  async function load() {
    if (document !== null) return document
    if (loading === null) {
      loading = readDocument(file).then((result) => {
        document = result.document
        return result.document
      })
    }
    return loading
  }

  /**
   * Publish one document atomically.
   * @param next - the new committed value.
   */
  async function persist(next) {
    const body = `${JSON.stringify(next, null, 2)}\n`
    if (Buffer.byteLength(body, 'utf8') > maxFileBytes) {
      throw failure('too-large', `the notes file would exceed ${maxFileBytes} bytes`)
    }
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const temp = `${file}.${process.pid}.${stamp()}.tmp`
    try {
      await writeFile(temp, body, { mode: 0o600 })
      await rename(temp, file)
    } catch (error) {
      try {
        await unlink(temp)
      } catch {
        // The temp file may never have been created; the original document is untouched.
      }
      throw error
    }
    document = next
  }

  /**
   * Validate and normalize one optional title.
   * @param title - raw title.
   * @returns the trimmed title, or undefined when absent.
   */
  function validTitle(title) {
    if (title === undefined || title === null) return undefined
    if (typeof title !== 'string') throw failure('invalid', 'title must be a string')
    const trimmed = title.trim()
    if (trimmed.length > MAX_TITLE_CHARS) throw failure('too-long', `a title is limited to ${MAX_TITLE_CHARS} characters`)
    return trimmed
  }

  /**
   * Validate one note content string.
   * @param content - raw content.
   * @returns the content.
   */
  function validContent(content) {
    if (typeof content !== 'string') throw failure('invalid', 'content must be a string')
    if (content.length > maxNoteChars) throw failure('too-long', `a note is limited to ${maxNoteChars} characters`)
    return content
  }

  /**
   * List note metadata, newest first.
   * @returns the document revision and the row list.
   */
  async function snapshot() {
    const current = await load()
    return {
      revision: current.updatedAt,
      file,
      notes: current.notes.map(toRow),
    }
  }

  /**
   * Read one note, or the most recently updated one.
   * @param id - note id, or undefined for the newest note.
   * @returns the full note.
   */
  async function get(id) {
    const current = await load()
    const note = id === undefined ? current.notes[0] : current.notes.find(entry => entry.id === id)
    if (note === undefined) throw failure('not-found', id === undefined ? 'the notebook is empty' : `no note with id ${JSON.stringify(id)}`)
    return cloneNote(note)
  }

  /**
   * Create an empty note or one with initial text.
   * @param input - optional title and content.
   * @returns the created note.
   */
  async function create(input = {}) {
    const title = validTitle(input.title) ?? ''
    const content = validContent(input.content ?? '')
    return serialized(async () => {
      const current = await load()
      if (current.notes.length >= maxNotes) {
        throw failure('too-many-notes', `the notebook is limited to ${maxNotes} notes`)
      }
      const draft = cloneDocument(current)
      const at = stamp()
      const note = {
        id: NOTE_PREFIX + randomUUID().replace(/-/gu, '').slice(0, 12),
        title,
        content,
        createdAt: at,
        updatedAt: at,
        exports: {},
      }
      draft.notes.unshift(note)
      draft.updatedAt = at
      await persist(draft)
      return cloneNote(note)
    })
  }

  /**
   * Replace a note's title and/or content.
   * @param id - note id.
   * @param patch - fields to replace.
   * @param expectedUpdatedAt - the version the caller read, when it wants a guard.
   * @returns the new note, or the current one when the guard failed.
   */
  async function update(id, patch, expectedUpdatedAt) {
    const title = validTitle(patch.title)
    const content = patch.content === undefined ? undefined : validContent(patch.content)
    return serialized(async () => {
      const current = await load()
      const index = current.notes.findIndex(entry => entry.id === id)
      if (index === -1) throw failure('not-found', `no note with id ${JSON.stringify(id)}`)
      if (Number.isFinite(expectedUpdatedAt) && current.notes[index].updatedAt !== expectedUpdatedAt) {
        return { ok: false, conflict: cloneNote(current.notes[index]) }
      }
      const draft = cloneDocument(current)
      const note = draft.notes[index]
      if (title !== undefined) note.title = title
      if (content !== undefined) note.content = content
      const at = stamp()
      note.updatedAt = at
      draft.updatedAt = at
      await persist(draft)
      return { ok: true, note: cloneNote(note) }
    })
  }

  /**
   * Append Markdown to a note, separated by one blank line.
   * @param id - note id.
   * @param text - Markdown to append.
   * @returns the updated note.
   */
  async function append(id, text) {
    const addition = validContent(text)
    return serialized(async () => {
      const current = await load()
      const index = current.notes.findIndex(entry => entry.id === id)
      if (index === -1) throw failure('not-found', `no note with id ${JSON.stringify(id)}`)
      const draft = cloneDocument(current)
      const note = draft.notes[index]
      const existing = note.content.replace(/\s+$/u, '')
      note.content = existing === '' ? addition : `${existing}\n\n${addition}`
      if (note.content.length > maxNoteChars) {
        throw failure('too-long', `a note is limited to ${maxNoteChars} characters`)
      }
      const at = stamp()
      note.updatedAt = at
      draft.updatedAt = at
      await persist(draft)
      return cloneNote(note)
    })
  }

  /**
   * Return the newest note, creating one when the notebook is empty.
   *
   * Idempotent inside the mutation queue: two concurrent openers of an empty
   * notebook share one created note instead of producing two.
   *
   * @returns the newest note and whether this call created it.
   */
  async function ensure() {
    return serialized(async () => {
      const current = await load()
      if (current.notes.length > 0) {
        return { note: cloneNote(current.notes[0]), created: false }
      }
      const draft = cloneDocument(current)
      const at = stamp()
      const note = {
        id: NOTE_PREFIX + randomUUID().replace(/-/gu, '').slice(0, 12),
        title: '',
        content: '',
        createdAt: at,
        updatedAt: at,
        exports: {},
      }
      draft.notes.unshift(note)
      draft.updatedAt = at
      await persist(draft)
      return { note: cloneNote(note), created: true }
    })
  }

  /**
   * Remove one note.
   * @param id - note id.
   * @returns whether the note existed.
   */
  async function remove(id) {
    return serialized(async () => {
      const current = await load()
      if (!current.notes.some(entry => entry.id === id)) return false
      const draft = cloneDocument(current)
      draft.notes = draft.notes.filter(entry => entry.id !== id)
      draft.updatedAt = stamp()
      await persist(draft)
      return true
    })
  }

  /**
   * Choose the destination file for one export without clobbering another file.
   * @param current - committed document.
   * @param note - note being exported.
   * @param format - `md` or `txt`.
   * @param directory - absolute destination directory.
   * @returns the absolute target path.
   */
  async function chooseExportPath(current, note, format, directory) {
    const extension = EXPORT_EXTENSIONS[format]
    const stem = sanitizeFileName(deriveDisplayTitle(note.title, note.content)) || fallbackFileName(Date.now())
    const recorded = note.exports[format]
    const preferred = join(directory, `${stem}.${extension}`)
    if (recorded === preferred) return preferred
    let candidate = preferred
    let suffix = 1
    while (suffix <= 50) {
      const owner = current.notes.find(entry => entry.id !== note.id && entry.exports[format] === candidate)
      const taken = owner !== undefined || await fileExists(candidate)
      if (!taken) return candidate
      suffix += 1
      candidate = join(directory, `${stem} (${suffix}).${extension}`)
    }
    return join(directory, `${stem} (${Date.now()}).${extension}`)
  }

  /**
   * Write one note to a local file as Markdown or plain text.
   * @param id - note id.
   * @param format - `md` or `txt`.
   * @param directory - optional absolute destination directory.
   * @returns the written path and its byte length.
   */
  async function exportNote(id, format, directory) {
    if (typeof format !== 'string' || EXPORT_EXTENSIONS[format] === undefined) {
      throw failure('invalid', `format must be one of ${Object.keys(EXPORT_EXTENSIONS).join(', ')}`)
    }
    const targetDir = typeof directory === 'string' && directory.trim() !== '' ? directory.trim() : exportDir
    if (!isAbsolute(targetDir)) throw failure('invalid', 'the export directory must be an absolute path')
    const current = await load()
    const note = current.notes.find(entry => entry.id === id)
    if (note === undefined) throw failure('not-found', `no note with id ${JSON.stringify(id)}`)
    const target = await chooseExportPath(current, note, format, targetDir)
    const body = format === 'md'
      ? `${note.content.replace(/\s+$/u, '')}\n`
      : markdownToPlainText(note.content)
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    const temp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    try {
      await writeFile(temp, body, { mode: 0o644 })
      await rename(temp, target)
    } catch (error) {
      try {
        await unlink(temp)
      } catch {
        // Nothing to clean up when the temp file was never written.
      }
      throw error
    }
    await serialized(async () => {
      const fresh = await load()
      const index = fresh.notes.findIndex(entry => entry.id === id)
      if (index === -1) return
      const draft = cloneDocument(fresh)
      draft.notes[index].exports = { ...draft.notes[index].exports, [format]: target }
      await persist(draft)
    })
    return { path: target, bytes: Buffer.byteLength(body) }
  }

  return { snapshot, get, create, ensure, update, append, remove, exportNote }
}

// ── tool ───────────────────────────────────────────────────────────────────

/** Model-facing description: what the notebook is and how to edit it safely. */
const TOOL_DESCRIPTION = [
  "Read and edit the user's DSH notebook — the Markdown notes shown in the right Sidebar's Notes tab.",
  '',
  '- `list`: every note with its id, display title, size, and last update.',
  '- `read`: one note\'s full Markdown (omit `id` for the most recently updated note).',
  '- `create`: add a note with an optional title and Markdown content.',
  '- `update`: replace a note\'s title and/or full Markdown content.',
  '- `append`: add Markdown at the end of a note; prefer this over rewriting a long note.',
  '- `delete`: remove one note.',
  '',
  'Read before editing. The user may be typing in the same note: pass `updatedAt` from your last read so a stale update is refused instead of overwriting their work, then read again and retry.',
].join('\n')

/**
 * Render the model-facing tool result for one call.
 * @param args - the call arguments.
 * @param value - the canonical value returned by `execute`.
 * @returns the text content block payload.
 */
function renderToolResult(args, value) {
  const action = args?.action
  if (action === 'list') {
    const notes = Array.isArray(value?.notes) ? value.notes : []
    if (notes.length === 0) return 'The notebook has no notes.'
    const lines = notes.map((note) => {
      const title = note.display === '' ? '(untitled)' : note.display
      const when = new Date(note.updatedAt).toISOString()
      return `- ${note.id} · ${title} · ${note.chars} chars · updated ${when}`
    })
    return [`${notes.length} note(s):`, ...lines].join('\n')
  }
  if (action === 'read') {
    const note = value?.note
    if (note === undefined) return 'No note was returned.'
    const title = note.title !== '' ? note.title : (deriveDisplayTitle('', note.content) || '(untitled)')
    return [`# ${title}`, `id: ${note.id}`, '', note.content].join('\n')
  }
  if (action === 'delete') {
    return `Deleted note ${value?.id ?? ''}.`
  }
  const note = value?.note
  if (note === undefined) return 'Done.'
  const title = note.title !== '' ? note.title : (deriveDisplayTitle('', note.content) || '(untitled)')
  return `Saved "${title}" (id: ${note.id}, ${note.content.length} chars, updatedAt: ${note.updatedAt}).`
}

/**
 * Build the `notes` tool definition over one store.
 * @param store - the notebook store.
 * @returns a raw tool definition matching the registry's contract.
 */
export function buildNotesTool(store) {
  return {
    name: 'notes',
    description: TOOL_DESCRIPTION,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'read', 'create', 'update', 'append', 'delete'],
          description: 'Operation to perform.',
        },
        id: {
          type: 'string',
          description: 'Note id from `list` or `create`. Required for read (optional), update, append, and delete.',
        },
        title: {
          type: 'string',
          description: 'Note title (create/update). An empty string clears the explicit title.',
        },
        content: {
          type: 'string',
          description: 'Markdown content for create/update, or the Markdown to append for append.',
        },
        updatedAt: {
          type: 'number',
          description: "The note's updatedAt from a previous read; when given, the update is refused if the note changed since.",
        },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args, value) => [{ type: 'text', text: renderToolResult(args, value) }],
    },
    async execute(rawArgs) {
      if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
        throw new Error('notes: arguments must be an object')
      }
      const args = rawArgs
      const action = args.action
      const requireId = () => {
        if (typeof args.id !== 'string' || args.id === '') {
          throw new Error(`notes: ${String(action)} needs the note id`)
        }
        return args.id
      }
      switch (action) {
        case 'list': {
          const state = await store.snapshot()
          return { notes: state.notes }
        }
        case 'read': {
          const note = await store.get(typeof args.id === 'string' && args.id !== '' ? args.id : undefined)
          return { note }
        }
        case 'create': {
          const note = await store.create({ title: args.title, content: args.content })
          return { note }
        }
        case 'update': {
          const id = requireId()
          const patch = {}
          if (typeof args.title === 'string') patch.title = args.title
          if (typeof args.content === 'string') patch.content = args.content
          if (patch.title === undefined && patch.content === undefined) {
            throw new Error('notes: update needs `title` or `content`')
          }
          const expected = Number.isFinite(args.updatedAt) ? args.updatedAt : undefined
          const result = await store.update(id, patch, expected)
          if (result.ok === false) {
            throw new Error(`notes: "${id}" changed since you read it (updatedAt is now ${result.conflict.updatedAt}); read it again before updating`)
          }
          return { note: result.note }
        }
        case 'append': {
          const id = requireId()
          const note = await store.append(id, args.content)
          return { note }
        }
        case 'delete': {
          const id = requireId()
          const deleted = await store.remove(id)
          if (deleted === false) throw new Error(`notes: no note with id ${JSON.stringify(id)}`)
          return { deleted: true, id }
        }
        default:
          throw new Error(`notes: unknown action ${JSON.stringify(action)}; use list, read, create, update, append, or delete`)
      }
    },
  }
}

// ── routes ─────────────────────────────────────────────────────────────────

/**
 * Register the plugin's same-origin routes for as long as the web server lives.
 * @param server - the Harness web server service.
 * @param store - the notebook store.
 * @returns the disposer that removes every route.
 */
export function registerRoutes(server, store) {
  const disposers = []
  const route = (method, path, handler) => {
    disposers.push(server.register({
      kind: 'exact',
      path,
      handler: (req, res) => {
        const reason = refuse(req)
        if (reason !== undefined) {
          json(res, 403, { ok: false, code: 'forbidden', message: reason })
          return
        }
        if (req.method !== method) {
          json(res, 405, { ok: false, code: 'method', message: `use ${method}` })
          return
        }
        guarded(res, () => handler(req, res))
      },
    }))
  }
  route('GET', `${ROUTE_PREFIX}/state`, async (req, res) => {
    const state = await store.snapshot()
    json(res, 200, { ok: true, revision: state.revision, notes: state.notes })
  })
  route('GET', `${ROUTE_PREFIX}/note`, async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const id = url.searchParams.get('id')
    const note = await store.get(id === null || id === '' ? undefined : id)
    json(res, 200, { ok: true, note })
  })
  route('POST', `${ROUTE_PREFIX}/create`, async (req, res) => {
    const body = await readJson(req)
    const note = await store.create({ title: body.title, content: body.content })
    json(res, 200, { ok: true, note })
  })
  route('POST', `${ROUTE_PREFIX}/ensure`, async (req, res) => {
    const result = await store.ensure()
    json(res, 200, { ok: true, note: result.note, created: result.created })
  })
  route('POST', `${ROUTE_PREFIX}/update`, async (req, res) => {
    const body = await readJson(req)
    if (typeof body.id !== 'string' || body.id === '') throw failure('invalid', 'id is required')
    const result = await store.update(
      body.id,
      { title: body.title, content: body.content },
      Number.isFinite(body.expectedUpdatedAt) ? body.expectedUpdatedAt : undefined,
    )
    if (result.ok === false) {
      json(res, 409, { ok: false, code: 'conflict', message: 'the note changed elsewhere', note: result.conflict })
      return
    }
    json(res, 200, { ok: true, note: result.note })
  })
  route('POST', `${ROUTE_PREFIX}/delete`, async (req, res) => {
    const body = await readJson(req)
    if (typeof body.id !== 'string' || body.id === '') throw failure('invalid', 'id is required')
    const deleted = await store.remove(body.id)
    json(res, 200, { ok: true, deleted })
  })
  route('POST', `${ROUTE_PREFIX}/export`, async (req, res) => {
    const body = await readJson(req)
    if (typeof body.id !== 'string' || body.id === '') throw failure('invalid', 'id is required')
    const result = await store.exportNote(body.id, body.format, body.directory)
    json(res, 200, { ok: true, path: result.path, bytes: result.bytes })
  })
  return () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        // Disposal races a shutting-down server; nothing left to remove.
      }
    }
  }
}

// ── plugin ─────────────────────────────────────────────────────────────────

/**
 * Register the notebook store, the `notes` tool, and the browser routes.
 * @param ctx - Host plugin context.
 * @param rawConfig - the row's config.
 */
export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const store = createNotesStore({
    file: config.file,
    exportDir: config.exportDir,
    maxNotes: config.maxNotes,
    maxNoteChars: config.maxNoteChars,
    maxFileBytes: config.maxFileBytes,
  })
  ctx.effect(() => {
    const fiber = ctx.inject(['tools'], (scope) => {
      scope.effect(() => scope.tools.register(buildNotesTool(store)), 'dsh-notes: notes tool')
    })
    return () => {
      try {
        fiber.dispose()
      } catch {
        // The fiber may already be settled during shutdown.
      }
    }
  }, 'dsh-notes: tool host')
  ctx.effect(() => {
    const fiber = ctx.inject(['webServer'], (scope) => {
      scope.effect(() => registerRoutes(scope.webServer, store), 'dsh-notes: routes')
    })
    return () => {
      try {
        fiber.dispose()
      } catch {
        // The fiber may already be settled during shutdown.
      }
    }
  }, 'dsh-notes: web routes')
}
