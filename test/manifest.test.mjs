/**
 * Static checks for the dsh-notes bundle: manifest wiring, the patch row,
 * localized display metadata, and the icon asset.
 */

import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { test } from 'node:test'

const root = new URL('../', import.meta.url)

/** Read one package file as UTF-8. */
function readText(name) {
  return readFile(new URL(name, root), 'utf8')
}

test('the package is a dsh bundle with a web client half', async () => {
  const manifest = JSON.parse(await readText('package.json'))
  assert.equal(manifest.name, 'dsh-markdown-notes')
  assert.equal(manifest.version, '0.1.0')
  assert.equal(manifest.private, undefined)
  assert.equal(manifest.license, 'MIT')
  assert.equal(manifest.type, 'module')

  assert.deepEqual(manifest.exports, {
    '.': './index.js',
    './client': './client.js',
    './locale/*.json': './locale/*.json',
    './icon': './icon.svg',
  })
  for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'locale/*.json', 'LICENSE', 'README.md', 'test', 'icon.svg']) {
    assert.ok(manifest.files.includes(file), `files includes ${file}`)
  }

  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, true)
  for (const dependency of [
    '@deepseek-ai/dsh-client-ui-commands',
    '@deepseek-ai/dsh-client-ui-sidebar-right',
    '@deepseek-ai/dsh-client-shortcuts',
  ]) {
    assert.ok(manifest.dsh.client.inject.includes(dependency), `client inject lists ${dependency}`)
  }
})

test('the patch inserts exactly the notes host row', async () => {
  const patch = await readText('cordis.patch.yml')
  assert.equal((patch.match(/- insert:/gu) ?? []).length, 1)
  assert.match(patch, /id: notes/u)
  assert.match(patch, /name: 'dsh-markdown-notes'/u)
  assert.match(patch, /config: \{\}/u)
})

test('the package ships the MIT license', async () => {
  const license = await readText('LICENSE')
  assert.match(license, /^MIT License/u)
  assert.match(license, /Copyright \(c\) 2026 Alen Hu/u)
  assert.match(license, /Permission is hereby granted, free of charge/u)
})

test('the host half exports the plugin and its testable helpers', async () => {
  const host = await readText('index.js')
  assert.match(host, /export function apply\(ctx, rawConfig\)/u)
  for (const name of [
    'resolveConfig',
    'parseDocument',
    'deriveDisplayTitle',
    'sanitizeFileName',
    'markdownToPlainText',
    'createNotesStore',
    'buildNotesTool',
    'registerRoutes',
    'refuse',
  ]) {
    assert.match(host, new RegExp(`export function ${name}\\b`, 'u'), `exports ${name}`)
  }
  assert.match(host, /name: 'notes'/u, 'registers the notes tool')
  assert.match(host, /\/dsh-notes/u, 'owns the route prefix')
  assert.doesNotMatch(host, /from '@deepseek-ai\//u, 'the host half imports no Harness package')
})

test('the client half registers the package factory and every seat', async () => {
  const client = await readText('client.js')
  const manifest = JSON.parse(await readText('package.json'))
  assert.match(client, /window\.__ModuleLoader__\.load\(/u)
  assert.match(client, new RegExp(`id: '${manifest.name}'`, 'u'), 'the loader id matches the package name')
  assert.match(client, /factory\(require\)/u)
  assert.match(client, /sidebarRightTabs\.register/u)
  assert.match(client, /sidebar\.right\.pane\.tab/u)
  assert.match(client, /commandUi\.register/u)
  assert.match(client, /shortcuts\.register/u)
  assert.match(client, /name: 'notes'/u)
  assert.doesNotMatch(client, /require\('@deepseek-ai\//u, 'the client half imports no Harness package')
})

test('both locales carry display title and description', async () => {
  for (const locale of ['en', 'zh']) {
    const parsed = JSON.parse(await readText(`locale/${locale}.json`))
    assert.equal(typeof parsed.meta.title, 'string')
    assert.equal(typeof parsed.meta.description, 'string')
    assert.ok(parsed.meta.title.length > 0)
    assert.ok(parsed.meta.description.length > 40, 'the description explains usage and limits')
  }
})

test('the icon is a self-contained 36px SVG within the size limit', async () => {
  const info = await stat(new URL('icon.svg', root))
  assert.ok(info.size > 0 && info.size < 256 * 1024, 'icon fits the 256 KiB limit')
  const svg = await readText('icon.svg')
  assert.match(svg, /^<svg /u)
  assert.match(svg, /viewBox="0 0 36 36"/u)
  assert.match(svg, /aria-label="Notes"/u)
  for (const forbidden of ['<script', '<text', '<style', '<image', 'foreignObject', 'onload=']) {
    assert.ok(!svg.includes(forbidden), `icon omits ${forbidden}`)
  }
})

test('the README documents the entry points, data, tool, and limits', async () => {
  const readme = await readText('README.md')
  assert.match(readme, /\/notes/u)
  assert.match(readme, /~\/\.dsh\/notes\/notes\.json/u)
  assert.match(readme, /`notes` tool/u)
  assert.match(readme, /Quote/u)
  assert.match(readme, /Export/u)
  assert.match(readme, /Known limitations/u)
  assert.match(readme, /https:\/\/www\.npmjs\.com\/package\/dsh-markdown-notes/u)
  assert.match(readme, /npx @deepseek-ai\/dsh plugin --profile web add dsh-markdown-notes/u)
  assert.match(readme, /\[MIT\]\(LICENSE\)/u)

  const chinese = await readText('README.zh.md')
  assert.match(chinese, /\/notes/u)
  assert.match(chinese, /~\/\.dsh\/notes\/notes\.json/u)
  assert.match(chinese, /`notes` 工具/u)
  assert.match(chinese, /引用/u)
  assert.match(chinese, /导出/u)
  assert.match(chinese, /已知限制/u)
  assert.match(chinese, /https:\/\/www\.npmjs\.com\/package\/dsh-markdown-notes/u)
  assert.match(chinese, /npx @deepseek-ai\/dsh plugin --profile web add dsh-markdown-notes/u)
  assert.match(chinese, /\[MIT\]\(LICENSE\)/u)
})
