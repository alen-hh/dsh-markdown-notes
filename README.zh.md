[English](README.md) | [简体中文](README.zh.md)

# dsh-markdown-notes：右侧栏笔记

[![npm version](https://img.shields.io/npm/v/dsh-markdown-notes.svg)](https://www.npmjs.com/package/dsh-markdown-notes)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

在右侧边栏放一个 Markdown 笔记本，支持编辑与预览分屏、一键引用到对话、导出 TXT/MD 到本机，并让 Harness 通过 `notes` 工具读取和修改笔记内容。

## 安装

插件已发布到 npm：[`dsh-markdown-notes`](https://www.npmjs.com/package/dsh-markdown-notes)，源码和 issue 在 GitHub：[`alen-hh/dsh-markdown-notes`](https://github.com/alen-hh/dsh-markdown-notes)。

`dsh-markdown-notes` 是一个 DSH bundle，不是业务项目中的普通 npm 依赖；单独执行 `npm install dsh-markdown-notes` 不会把它注册到 DSH。请用 DSH CLI 或插件管理器安装到 profile。它要求 DSH `^0.3.0-rc.2`（声明在 `engines.dsh` 中）。

### 从 npm 安装（推荐）

```sh
npx @deepseek-ai/dsh plugin --profile web add dsh-markdown-notes
```

如果 `dsh` 已在 `PATH` 中，同一条命令为 `dsh plugin --profile web add dsh-markdown-notes`。把 `web` 换成你要安装的 profile 名称（Desktop 应用请使用本机 Desktop profile 的名称）。也可以使用 DSH 的 **设置 → 插件 → 添加插件**，输入 `dsh-markdown-notes`。如果 bundle 没有自动启用，请手动启用；客户端模块没有自动加载时刷新一次页面。

### 从 GitHub 安装

```sh
npx @deepseek-ai/dsh plugin --profile web add github:alen-hh/dsh-markdown-notes
```

### 从本地目录安装

```sh
npx @deepseek-ai/dsh plugin --profile web add /path/to/dsh-markdown-notes
```

也可以使用 DSH 的 **设置 → 插件 → 添加插件** 选择本地目录。

## 入口

| 方式 | 行为 |
| --- | --- |
| 输入 `/notes` 回车 | 打开右侧栏「笔记」标签页并聚焦编辑器 |
| 右侧栏「+」→ 引导页 →「笔记」卡片 | 同上 |
| `Cmd/Ctrl + Alt + N` | 同上；没有前台会话时状态栏会提示「先打开一个对话」 |

右侧栏需要一个已打开的会话。笔记本本身是跨会话的一份，不随会话切换。

## 面板

- 顶部工具行：笔记列表开关、标题输入、引用、保存为 Markdown、更多操作。
- 视图：**编辑 / 分屏 / 预览** 三态；打开笔记面板时默认进入「编辑」视图，切换只在当前面板内有效。分屏时面板宽度 ≥ 520px 左右分栏，更窄时自动改为上下分栏。
- 空笔记的编辑器显示占位提示「支持 Markdown 语法。」。
- ☰ 打开笔记弹窗：列表显示标题、更新时间与字数；点一行切换笔记；每行右侧的垃圾桶图标点第一次变成「确认删除」，再点一次删除；顶部「新建笔记」创建并直接进入编辑。
- 状态行显示保存状态与字数；保存成功、导出路径、引用结果等一次性提示也显示在这里，4 秒后自动回落。
- `Cmd/Ctrl+S` 在编辑器内保存并导出 Markdown；`Tab` 在编辑器内插入两个空格。
- 还没有笔记时，首次打开会自动建一条空笔记；之后用弹窗顶部的「新建笔记」或空状态里的按钮创建。
- 从 `/notes`、右侧栏引导卡片或快捷键打开时，编辑器会自动获得焦点（分屏/预览视图下同样适用）。

## 引用到对话

点工具行的「引用」：

1. 编辑器里有选区 → 引用选中文本；
2. 否则预览区里有选区 → 引用该选区；
3. 否则引用整篇 Markdown（超过 20,000 字时要求先选段）。

引用以 Markdown 块引用（`>`）插入当前会话输入框，并显示为引用 chip；提示里带笔记标题、来源「笔记」与字数。插入后焦点回到输入框。

## 导出到本机

「保存」按钮直接导出 `.md`；`⋯` 菜单里还可选择：

- 保存为 Markdown（.md）
- 保存为纯文本（.txt，去掉 Markdown 标记，链接保留 `文本 (URL)`）
- 更改保存文件夹…（系统目录选择器，选择后记住）
- 让 Harness 编辑

删除笔记在 ☰ 笔记弹窗里完成（每行右侧的删除图标，二次确认）。

默认目录是 `~/Downloads`。文件名取自标题（去掉 `/ : * ? " < > |` 等非法字符，最多 60 字），无标题时用 `note-YYYYMMDD-HHmm`。同一条笔记、同一格式重复保存会覆盖同一个文件；不同笔记或目录里已有同名文件时自动加 ` (2)`、` (3)` 后缀，避免互相覆盖。

## 让 Harness 编辑

`⋯` →「让 Harness 编辑」会把下面这句插到输入框光标处（有内容时先换行）：

```
请用 notes 工具查看并修改我的笔记「标题」（id：n_xxxxxxxxxxxx）。
```

补上你的要求再发送即可。Harness 改动后，面板每 3 秒轮询一次（重新切回标签页会立即刷新）；编辑器未聚焦且没有未保存改动时会自动载入最新内容，否则显示「有新的改动 / 这篇笔记刚刚被修改过」横幅，由你选择载入最新还是保留本地并覆盖。正在编辑时发起的保存会带上版本号，被拒绝时返回 409，不会静默覆盖；关闭标签页时最后一次自动保存同样带版本号。

如果 Harness 在你编辑时删除了这篇笔记，横幅会让你「另存为新笔记」（保留当前文字）或「新建笔记」；不会悄悄丢掉，也不会把内容写回一条已删除的笔记。

## 数据与隐私

- 笔记保存在 `~/.dsh/notes/notes.json`（遵循 `DSH_HOME`，可用配置里的 `file` 改路径）。目录 0700、文件 0600，写入为临时文件 + 原子重命名。
- 内容只在本机；只有你引用到对话、导出到文件，或 Harness 通过 `notes` 工具读取时，内容才会离开这个文件。
- 文档 JSON 损坏时会把原文件改名为 `notes.json.corrupt-<时间>` 再以空笔记本启动，不静默覆盖原数据。
- 上限：500 条笔记、单条 100,000 字、文档 4 MiB（均可在配置里调整）。
- 禁用插件不会删除笔记；重新启用即可继续使用。

## `notes` 工具

模型可用的全局工具，参数 `action`：

| action | 作用 |
| --- | --- |
| `list` | 列出 id、标题、字数、更新时间 |
| `read` | 读一条笔记的完整 Markdown（省略 `id` 时读最近更新的一条） |
| `create` | 新建笔记（`title`、`content`） |
| `update` | 替换标题和/或全文；传 `updatedAt` 时若已被改动则拒绝 |
| `append` | 在末尾追加 Markdown（长笔记优先用它） |
| `delete` | 删除一条笔记 |

工具返回给模型的内容里，`read` 会带上完整正文，写操作会给出 id 与版本号。

## 配置

```yaml
- id: notes
  name: 'dsh-markdown-notes'
  config:
    file: /path/to/notes.json       # 默认 $DSH_HOME/notes/notes.json
    exportDir: /path/to/folder      # 默认 ~/Downloads
    maxNotes: 500
    maxNoteChars: 100000
    maxFileBytes: 4194304
```

未知键会在激活期报错。

## 已知限制

- 笔记是单一笔记本，不按会话或工作区分开；没有多设备同步。
- Harness 的改动最多延迟约 3 秒出现在面板上（轮询，无推送）；切回标签页、窗口重新获得焦点时会立即刷新一次。
- Markdown 是常用子集：标题、段落、粗体/斜体/删除线、行内代码、围栏代码块、列表（含任务与嵌套）、引用、水平线、GFM 表格、链接、图片、自动链接。不渲染内嵌 HTML、KaTeX、Mermaid 或脚注。
- 链接只允许 `http/https/mailto`，图片只允许 `http/https`；其余按纯文本显示，避免脚本或本地文件跳转。
- 笔记本表面依赖右侧栏，所以没有会话时不可见；没有 Web 服务时面板提示服务未就绪，而 `notes` 工具仍可用。
- 导出目录需要可写；目录不存在时会自动创建。

## 开发与测试

```sh
cd /path/to/dsh-markdown-notes
node --check index.js
node --check client.js
node --test test/host.test.mjs test/client.test.mjs test/manifest.test.mjs
```

## 许可证

[MIT](LICENSE) © 2026 Alen Hu。
