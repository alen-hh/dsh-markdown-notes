[English](README.md) | [简体中文](README.zh.md)

# dsh-markdown-notes: Sidebar notes

[![npm version](https://img.shields.io/npm/v/dsh-markdown-notes.svg)](https://www.npmjs.com/package/dsh-markdown-notes)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Put a Markdown notebook in the right sidebar: split edit and preview, one-click quoting into the conversation, export TXT/MD to the local machine, and let Harness read and modify note content through the `notes` tool.

## Install

Published on npm as [`dsh-markdown-notes`](https://www.npmjs.com/package/dsh-markdown-notes); source and issues are at [`alen-hh/dsh-markdown-notes`](https://github.com/alen-hh/dsh-markdown-notes).

`dsh-markdown-notes` is a DSH bundle, not an ordinary project dependency: running `npm install dsh-markdown-notes` alone does not register it in DSH. Install it into a DSH profile with the DSH CLI or the plugin manager. It requires DSH `^0.3.0-rc.2` (declared in `engines.dsh`).

### From npm (recommended)

```sh
npx @deepseek-ai/dsh plugin --profile web add dsh-markdown-notes
```

If `dsh` is already on your `PATH`, the same command is `dsh plugin --profile web add dsh-markdown-notes`. Replace `web` with the profile you want to install into (for the Desktop app, use your Desktop profile's name). You can also open **Settings → Plugins → Add plugin** in DSH and enter `dsh-markdown-notes`. Enable the bundle if it is not enabled automatically, and refresh the page if the client module does not load.

### From GitHub

```sh
npx @deepseek-ai/dsh plugin --profile web add github:alen-hh/dsh-markdown-notes
```

### From a local checkout

```sh
npx @deepseek-ai/dsh plugin --profile web add /path/to/dsh-markdown-notes
```

You can also use **Settings → Plugins → Add plugin** and choose the local directory.

## Entry points

| Method | Behavior |
| --- | --- |
| Type `/notes` and press Enter | Open the right sidebar "Notes" tab and focus the editor |
| Right sidebar "+" → guide page → "Notes" card | Same as above |
| `Cmd/Ctrl + Alt + N` | Same as above; when there is no foreground session the status bar prompts "Open a conversation first" (`先打开一个对话`) |

The right sidebar requires an open session. The notebook itself is a single cross-session one and does not switch with sessions.

## Panel

- Top tool row: note list toggle, title input, quote, save as Markdown, more actions.
- View: **Edit / Split / Preview** three states; opening the notes panel starts in the "Edit" view, and switching applies only within the current panel. In split view, a panel width ≥ 520px splits left/right; narrower widths automatically switch to top/bottom.
- The editor for an empty note shows the placeholder "Markdown is supported." (`支持 Markdown 语法。`).
- ☰ opens the notes modal: the list shows title, updated time, and character count; click a row to switch notes; the trash icon on the right of each row turns into "Confirm delete" on the first click and deletes on the second; "New note" at the top creates one and goes straight into editing.
- The status row shows save status and character count; one-off notices such as save success, export path, and quote result also appear here, and revert automatically after 4 seconds.
- `Cmd/Ctrl+S` in the editor saves and exports Markdown; `Tab` inserts two spaces in the editor.
- When there are no notes yet, the first open automatically creates an empty note; afterwards create one with "New note" at the top of the modal or the button in the empty state.
- When opened from `/notes`, the right sidebar guide card, or the shortcut, the editor gets focus automatically (also in split/preview views).

## Quote into the conversation

Click "Quote" in the tool row:

1. If the editor has a selection → quote the selected text;
2. Otherwise, if the preview area has a selection → quote that selection;
3. Otherwise quote the whole Markdown (if over 20,000 characters, you are asked to select a section first).

The quote is inserted into the current session's composer as a Markdown blockquote (`>`) and shown as a quote chip; the hint includes the note title, the source "Notes", and the character count. After insertion, focus returns to the composer.

## Export locally

The "Save" button exports `.md` directly; the `⋯` menu also offers:

- Save as Markdown (.md)
- Save as plain text (.txt, strips Markdown markup, links keep `text (URL)`)
- Change save folder… (system directory picker, remembered after selection)
- Let Harness edit

Deleting a note is done in the ☰ notes modal (delete icon on the right of each row, with confirmation).

The default directory is `~/Downloads`. The filename comes from the title (illegal characters such as `/ : * ? " < > |` are removed, max 60 characters), or `note-YYYYMMDD-HHmm` when untitled. Saving the same note in the same format repeatedly overwrites the same file; for different notes, or when a file with the same name already exists in the directory, a ` (2)`, ` (3)` suffix is added automatically to avoid overwriting each other.

## Let Harness edit

`⋯` → "Let Harness edit" inserts the following sentence at the composer cursor (with a newline first if there is content):

```
请用 notes 工具查看并修改我的笔记「标题」（id：n_xxxxxxxxxxxx）。
```

Add your request and send. After Harness makes changes, the panel polls every 3 seconds (switching back to the tab refreshes immediately); when the editor is not focused and has no unsaved changes, the latest content is loaded automatically; otherwise a "There are new changes / This note was just modified" banner appears, letting you choose to load the latest or keep the local version and overwrite. A save started while editing carries a version number; if rejected it returns 409 and does not silently overwrite; the last autosave when closing the tab also carries a version number.

If Harness deletes this note while you are editing, the banner lets you "Save as new note" (keeping the current text) or "New note"; it never silently loses it, and never writes the content back to a deleted note.

## Data and privacy

- Notes are stored in `~/.dsh/notes/notes.json` (respects `DSH_HOME`; the path can be changed with `file` in config). Directory 0700, file 0600, written as a temp file + atomic rename.
- Content is local only; it leaves this file only when you quote it into a conversation, export it to a file, or Harness reads it through the `notes` tool.
- When the document JSON is corrupted, the original file is renamed to `notes.json.corrupt-<time>` and an empty notebook starts, without silently overwriting the original data.
- Limits: 500 notes, 100,000 characters per note, 4 MiB per document (all adjustable in config).
- Disabling the plugin does not delete notes; re-enable it to continue using them.

## `notes` tool

A global tool available to the model, with parameter `action`:

| action | Effect |
| --- | --- |
| `list` | List id, title, character count, updated time |
| `read` | Read one note's full Markdown (omitting `id` reads the most recently updated one) |
| `create` | Create a note (`title`, `content`) |
| `update` | Replace the title and/or full text; when `updatedAt` is passed, reject if it has been changed since |
| `append` | Append Markdown at the end (prefer this for long notes) |
| `delete` | Delete a note |

In the content the tool returns to the model, `read` includes the full body, and write operations return the id and version number.

## Configuration

```yaml
- id: notes
  name: 'dsh-markdown-notes'
  config:
    file: /path/to/notes.json       # default $DSH_HOME/notes/notes.json
    exportDir: /path/to/folder      # default ~/Downloads
    maxNotes: 500
    maxNoteChars: 100000
    maxFileBytes: 4194304
```

Unknown keys cause an error at activation time.

## Known limitations

- Notes are a single notebook, not separated by session or workspace; there is no multi-device sync.
- Harness changes appear in the panel with up to about 3 seconds of delay (polling, no push); switching back to the tab or the window regaining focus refreshes once immediately.
- Markdown is a common subset: headings, paragraphs, bold/italic/strikethrough, inline code, fenced code blocks, lists (including tasks and nesting), blockquotes, horizontal rules, GFM tables, links, images, autolinks. Embedded HTML, KaTeX, Mermaid, and footnotes are not rendered.
- Links allow only `http/https/mailto`, and images only `http/https`; anything else is shown as plain text to avoid scripts or local-file navigation.
- The notebook surface depends on the right sidebar, so it is not visible without a session; without the Web service the panel says the service is not ready, while the `notes` tool still works.
- The export directory must be writable; it is created automatically when it does not exist.

## Development and testing

```sh
cd /path/to/dsh-markdown-notes
node --check index.js
node --check client.js
node --test test/host.test.mjs test/client.test.mjs test/manifest.test.mjs
```

## License

[MIT](LICENSE) © 2026 Alen Hu.
