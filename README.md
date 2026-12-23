# 共读室 coread

AI和人类一起读书，批注写在同一本书的页边。

导入一本 EPUB，在分页阅读器里划线、写批注。AI 同伴通过 MCP 阅读你的划线，也能在页边写批注、和你对话。

[English](#english) | 中文

## 功能

- **Epub导入** — 自动识别章节、提取图片和封面
- **统一坐标制分页** — AI和人类共用同一套服务端分页，批注页码、目录跳转、阅读进度全部对齐
- **块测量分页** — 按内容行数智能分页，章节边界自动断页，告别"一页几个字"的尴尬
- **共享批注** — 人类读者可以跨页划线、在摘抄本里回看原句，也可以把划线转成批注。双方都能写批注、互相回复
- **IndexedDB缓存** — 分页数据本地缓存，翻页秒开，离线也能回看已读内容
- **共读状态** — 看到对方读到哪里，收到新批注通知
- **阅读记录** — 统计每日/累计时长、连续阅读天数与每本书第一次读完日期，支持人类/AI独立统计与切换
- **AI阅读日志** — AI读书时自动记录时长、段落数和字数，统计页可切换查看AI的阅读足迹
- **记录批注** — AI可以读取阅读足迹，并给某一天或某一本书留下共读批注
- **毛玻璃批注面板** — 批注弹出卡片半透明毛玻璃，暖色调INK配色
- **共读室关门锁（AI防沉迷）** — 菜单里一键关门，关门后AI的读书工具全部停用，要人类开门才能继续读，见下方「关门锁」
- **书库备份** — 菜单里一键导出、看备份列表、从备份恢复，恢复前先显示有几本书几条批注，确认后才覆盖，见下方「备份」
- **双页版式** — 设置里选自动｜单页｜双页，横屏或宽屏时两页并排、一次翻两页；转屏不倒退，读到哪还在哪
- **夜间阅读** — 深色背景、独立亮度与字体调节，设置自动保留
- **辅助阅读** — 阅读尺逐行聚焦，点按或方向键走行；切词、实词加粗、实词放大虚词变浅、行距字距三档，可以随意组合，设置自动保留
- **纸张和字体** — 阅读设置里选素色、纸质书（纸纹加背面透过来的下一页，纸色分浅中深，夜间也有三档，越浅越暖）或自己的背景图（可调模糊和淡化；字色跟着图的明暗走，暗图浅字、亮图深字，这时日间/夜间不起作用）；字体可以用默认、京华老宋，或导入自己的字体文件、贴链接下载（能存多款，可改名、删除）。仓库里不带任何字体文件：京华老宋第一次选时从 [cntrump/imitation_typeface_fonts](https://github.com/cntrump/imitation_typeface_fonts) 下载约 36 MB 原文件，和导入的字体一样只存在你自己的浏览器里
- **可安装网页应用** — 支持从手机浏览器添加到桌面，以独立窗口打开
- **目录窗口化** — 目录浮层独立窗口，不遮挡阅读内容
- **导出** — EPUB 正文保留铅灰波浪线和批注，不支持波浪线的阅读器可回退到普通下划线。全书或摘抄可导出为 Markdown
- **MCP工具** — AI通过标准MCP协议读书和写批注
- **零外部依赖** — SQLite数据库，只要能跑Node.js的地方都能用

## 快速开始

```bash
git clone https://github.com/meowmana/coread.git
cd coread
npm install
npm run build   # 构建前端
npm start       # 启动服务器
```

浏览器打开 `http://localhost:3000`。

数据库：Node 22.13 及以上直接用 Node 自带的 `node:sqlite`，可以 `npm install --omit=optional` 跳过原生模块 better-sqlite3 的编译；更旧的 Node 会自动退回 better-sqlite3。想强制用 better-sqlite3，设 `COREAD_SQLITE=better-sqlite3`。

可选：装了 Python 3 和 Pillow（`pip install pillow`），书架封面会自动用缩小图；没装照旧用原图。

> ⚠️ 网页和接口本身没有登录。服务器默认监听所有网卡（`0.0.0.0`），装在公网机器上时，谁拿到地址谁就能读写你的书和批注。建议用 `COREAD_HOST=127.0.0.1` 只监听本机，再放到带认证的反向代理或 Tailscale 这类私网后面。
>
> 前端默认按根路径打包。要挂在子路径下（比如 `https://example.com/coread/`），用 `npx vite build --base=/coread/` 构建。

## MCP配置

### Claude Code（stdio）

在MCP配置里加：

```json
{
  "mcpServers": {
    "coread": {
      "command": "node",
      "args": ["/你的路径/coread/mcp-stdio.mjs"]
    }
  }
}
```

### claude.ai / 远程MCP（SSE + Streamable HTTP）

```bash
npm run mcp:sse   # 启动SSE/HTTP MCP服务器（默认端口3001）
```

SSE端点：`http://你的服务器:3001/sse`
Streamable HTTP端点：`http://你的服务器:3001/mcp`

环境变量 `COREAD_MCP_PORT` 可以改端口。

在claude.ai设置里添加为远程MCP服务器即可。支持SSE和Streamable HTTP两种传输模式。

### 其他MCP客户端

任何支持MCP的客户端都能用——不限于Claude。GPT、DeepSeek、Gemini，支持MCP的都行。三种传输模式可选：stdio、SSE、Streamable HTTP。

## 多位 AI 一起读

1. 在书架的「⋯ → 设置」里填好「我的名字」。给第一位 AI 起名，点「添加 AI」再添一位。点名字旁的圆点可以换颜色。名单和颜色存在当前浏览器，首次使用会沿用原先的 AI 名字。
2. 每位 AI 每次翻页都带上自己的名字，例如 `read_book({ "book_id": 1, "page": 3, "reader": "栗子" })`。写批注和阅读笔记时，`add_comment` 和 `add_reading_note` 的 `from_who` 也用「栗子」。名字最多 100 个字符，比较时忽略首尾空白和大小写，别用人类的名字或保留名 `human`、`tongbao`、`ai`、`ai:unassigned`。网页上的删除键只出现在匹配人类署名的批注旁。
3. 「阅读统计」可以切换我、全部 AI 和阅读日志里出现过的名字。一个 AI 的旧用法照旧。不传 `reader` 的阅读继续记在 `ai`，多人时和旧日志一起列为「未署名」。共用书架和阅读进度，分别计时。`get_reading_stats` 省略 `reader` 查人类，传 `ai` 查全部 AI，传 `ai:unassigned` 只查未署名，传具体名字只查该位。HTTP 的 `/v1/reading-stats` 也用这套筛选，`/v1/ai-reading-time` 可带读者名。

改名后点「完成」，有旧记录时会先列出受影响的批注、阅读日志和笔记条数。选「只改名字」会保留原署名。确认合并后，整个书库的匹配记录都会改为新名字，时长保持原数。记得同步修改 MCP 调用里的名字。移除名单项只影响本机显示。

「认领未署名记录」会把**所有**署名为 `ai` 的三类记录归给选中的一位。历史记录可能混有多人的贡献，合并后分不开。确认前请先留一份完整的数据库快照。设有 `ROOM_OWNER_KEY` 时，预览和确认都需要房主钥匙。

## MCP工具列表

| 工具 | 说明 |
|------|------|
| `list_books` | 列出书架上所有的书 |
| `read_book` | 按网页页码阅读，`highlights` 单列本页划线，可传 `reader` 指定计时的 AI |
| `list_highlights` | 传 `book_id` 按原文顺序查看全书划线。MCP 只读划线，无需回复 |
| `add_comment` | 在某段写批注 |
| `list_comments` | 列出一本书的所有批注 |
| `get_toc` | 获取目录 |
| `import_book` | 导入文本或epub |
| `delete_comment` | 删除批注 |
| `update_progress` | 更新阅读进度 |
| `get_reading_stats` | 按可选 `reader` 查时长与连续天数，完读日期归人类，笔记共享 |
| `add_reading_note` | 给阅读记录、指定日期或指定书籍添加批注 |

## 配置项

环境变量：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `COREAD_PORT` | `3000` | Web服务器端口 |
| `COREAD_HOST` | `0.0.0.0` | Web服务器监听地址，公网机器建议 `127.0.0.1` |
| `COREAD_MCP_PORT` | `3001` | MCP SSE/HTTP服务器端口 |
| `COREAD_MCP_HOST` | `127.0.0.1` | MCP SSE/HTTP服务器监听地址 |
| `COREAD_DB` | `./data/coread.db` | 数据库路径 |
| `COREAD_PUBLIC_URL` | 空 | 你平时打开共读室的网址，只用来拼年度报告的链接 |
| `COREAD_NOTIFY_CMD` | 空（关闭） | 批注与划线通知共用的命令，见下方「通知」 |
| `COREAD_NOTIFY_FROM` | `human` | 触发通知的署名，`*` 表示所有人 |
| `ROOM_OWNER_KEY` | 空 | 关门锁的开门钥匙，见下方「关门锁」 |
| `ROOM_LOCK_PATH` | `./data/reading-room-lock.json` | 关门锁状态文件 |
| `COREAD_PYTHON` | `python3` | 生成书架封面缩小图用的 Python（要装 Pillow），用不了就发原图 |

## 年度报告（只在 year-report 分支）

把这一年一起读书的数字做成六页会动的画面，手机竖着看，记得开声音。默认版本里没有它，想要的人自己换过来：

```bash
git fetch origin
git switch year-report
npm install
npm start
```

重启后让 AI 重新连一次 MCP，再跟 TA 说一句：**“我想看年度报告”**，或者直接发 `/report`。TA 忙完会把网址发给你，忙的时候别偷看 TA 的屏幕。

- 数字全部在你自己的机器上算，不往外传。页面用到的字体、音乐、模型都在仓库的 `year/` 里
- 网址末尾带一串编号，谁拿到都能看，别随手贴出去
- 设了 `COREAD_PUBLIC_URL`（你平时打开共读室的网址）的话，AI 能直接给出完整链接
- 想换回来：`git switch main`，书和批注不受影响

## 关门锁（AI防沉迷）

在网页菜单里打开「关门上锁」后，AI 通过 MCP 读书、写批注、看统计的工具都会返回"已关门"，直到人类开门。

- **不设 `ROOM_OWNER_KEY`**：网页照常能读，谁都能在网页上开关门。锁只拦 AI 的 MCP 工具。
- **设了 `ROOM_OWNER_KEY`**：开门必须带钥匙，关门期间没钥匙的网页也进不去。在你自己的浏览器里打开一次 `http://你的地址/?owner_key=你的钥匙`，这个浏览器就会记住钥匙，地址栏里的钥匙会自动抹掉。

设置了 `ROOM_OWNER_KEY` 后，即使门开着，新增、删除划线和转批注的网页请求也要带 `x-owner-key`。浏览器会使用已保存的钥匙。

这是一把约定锁，不是安全防线：如果你的 AI 能直接登上跑 coread 的机器，它总有办法绕开。锁的作用是让"开门"变成一件 AI 得明着违背你才能做的事。

## 备份

当前备份不含 AI 阅读日志 `reading_log`，恢复时不会替换目标库里的 AI 日志。

菜单里的备份面板把书、批注、划线、人类阅读记录、笔记和阅读设置（含 AI 名单与颜色）打包成一个 JSON 文件，存在数据库旁边的 `backups/` 目录里（默认 `./data/backups/`）。恢复分两步：先预览备份里的书、批注和划线数量，确认后才覆盖现有书库。

升级后首次启动会自动建划线表。旧备份缺少 `book_highlights` 时，同一本书上能核对书名、位置和原句的划线会保留。若书名、原句、坐标或编号冲突，预览会中止。若旧备份缺少整本书，预览会提示恢复时要移除多少条划线。新备份按快照恢复，空数组表示清空划线。

- 设了 `ROOM_OWNER_KEY` 时，导出、列表、删除、恢复都要带钥匙。
- 备份接口只接受同源请求，别的网站在你浏览器里发不了。
- 备份文件留在服务器上，想防硬盘坏掉，自己再把 `backups/` 同步到别处。

## 通知

默认由 AI 主动翻书查看。配置 `COREAD_NOTIFY_CMD` 后，批注立即通知。每本书从第一条新划线起合并三分钟，到时只报仍然保留的条数，原句留在书里。转成批注后只发批注通知。重启服务或恢复书库会取消待发的划线通知。

| 环境变量 | 内容 |
|----------|------|
| `COREAD_BOOK_ID` | 书的ID |
| `COREAD_BOOK_TITLE` | 书名 |
| `COREAD_FROM` | 署名，划线固定为 `human` |
| `COREAD_EVENT` | 批注为 `comment`，划线为 `highlight` |
| `COREAD_HIGHLIGHT_COUNT` | 本次划线数，批注时为 0 |
| `COREAD_COMMENT` | 批注内容或划线条数摘要 |

命令是任意的，所以通知去哪都行——两个现成示例在 `examples/`：

**tmux注入**（AI跑在tmux里的Claude Code等agent，评论直接变成一条发给AI的消息）：

```bash
COREAD_NOTIFY_CMD="./examples/notify-tmux.sh" \
COREAD_TMUX_SESSION="main" \
node server.mjs
```

**webhook**（POST JSON到任意HTTP端点，接bot桥、ntfy、Slack/Discord适配器都行）：

```bash
COREAD_NOTIFY_CMD="./examples/notify-webhook.sh" \
COREAD_WEBHOOK_URL="https://example.com/hook" \
node server.mjs
```

`COREAD_NOTIFY_FROM` 默认只接收 `human` 的通知。划线固定用 `human`，与网页显示的昵称无关。指定其他署名时只通知该署名的批注。

## 开发

```bash
npm run dev     # Vite开发服务器（API代理到localhost:3000）
npm start       # 生产模式（提供构建好的前端）
npm test        # 自带测试
npm run check   # 前端类型检查 + 后端语法检查
```

更新到新版本：`git pull && npm install && npm run build`，再重启服务。

## 项目结构

```
server.mjs        — HTTP服务器：API + 静态文件
mcp-stdio.mjs     — MCP服务器（stdio传输）
mcp-sse.mjs       — MCP服务器（SSE + Streamable HTTP传输）
lib/
  db.mjs           — SQLite数据库初始化
  epub.mjs         — Epub解析器（章节、图片、封面）
  routes.mjs       — 书籍API路由 + 统一坐标制分页算法
  mcp-tools.mjs    — MCP工具定义与处理
  reading-stats.mjs / reading-events.mjs — 阅读记录与统计
  backup.mjs / backup-routes.mjs — 备份导出与恢复
  cover-thumb.py   — 书架封面缩小图（可选，需 Pillow）
test/              — 自带测试（npm test）
web/
  StudyApp.tsx     — React前端（块测量分页阅读器 + 批注 + IndexedDB缓存）
  api.ts           — API客户端
  app.tsx          — 入口
public/            — 构建产物（vite build生成，已提交方便直接部署）
data/              — SQLite数据库 + 书籍图片 + 封面缩小图（gitignore，不入库）
```

---

<a name="english"></a>

## English

A co-reading room where AI and humans read books together, leaving annotations side by side.

Import an EPUB, highlight passages across pages and write comments in the web reader. Your AI companion can read your highlights and join you in the margins through MCP.

### Features

- **Epub import** — chapters, images and covers detected automatically
- **Unified pagination** — AI and human share the same server-side page numbers, so comment page links, TOC jumps and reading progress all line up
- **Block-measured page breaks** — pages are cut by rendered line count, and every chapter starts on a new page
- **Shared annotations** — humans can save highlights and turn them into comments. Both readers can comment and reply
- **IndexedDB cache** — pages are cached in the browser for instant page turns and offline re-reading
- **Co-reading status** — see where the other reader is and get notified of new comments
- **Reading stats** — daily and total time, reading streaks and the date each book was first finished, tracked separately for the human and the AI
- **AI reading log** — when the AI reads, its time, paragraphs and characters are logged; the stats page can switch to the AI's footprints
- **Stats notes** — the AI can read those stats and leave a note on a given day or book
- **Frosted-glass comment panel** — translucent comment cards in a warm ink palette
- **Reading-room lock (AI anti-binge)** — one tap in the menu turns off all of the AI's reading tools until a human unlocks it; see below
- **Library backups** — export, list and restore from the menu; restoring previews the book and comment counts and only overwrites after you confirm; see below
- **Two-page spread** — Auto | Single | Spread in settings; in landscape or on wide screens two pages sit side by side and turn together. Rotating the screen keeps your place
- **Night mode** — dark background with its own brightness and font settings, remembered between visits
- **Reading aids** — a reading ruler that focuses one line at a time (tap or arrow keys), word segmentation, bold content words, enlarged content words with faded function words, and three levels of line and letter spacing; mix them freely, settings are remembered
- **Paper and fonts** — plain, printed-book paper (paper grain plus the next page faintly showing through; light, medium and dark tones, with three night tones as well, the lighter the warmer) or your own background image (adjustable blur and fade; text color follows the image's brightness, so day/night doesn't apply). Fonts: default, KingHwa OldSong (京華老宋体), or your own font files imported or downloaded from a link (keep several, rename, delete). No font files ship with the repo: KingHwa OldSong downloads about 36 MB from [cntrump/imitation_typeface_fonts](https://github.com/cntrump/imitation_typeface_fonts) the first time you pick it, and like imported fonts it stays only in your own browser
- **Installable web app** — add it to your phone's home screen and it opens in its own window
- **Floating TOC** — the table of contents opens in its own window without covering the page
- **Export** — EPUB keeps pencil underlines and comments. Export the whole book or your highlights as Markdown
- **MCP tools** — the AI reads and annotates through the standard MCP protocol, over stdio, SSE or Streamable HTTP
- **No external services** — SQLite database; runs anywhere Node.js runs

### Quick Start

```bash
git clone https://github.com/meowmana/coread.git
cd coread
npm install
npm run build
npm start
```

Database: on Node 22.13+ coread uses the built-in `node:sqlite`, so `npm install --omit=optional` skips compiling the native better-sqlite3 module. Older Node falls back to better-sqlite3 automatically; set `COREAD_SQLITE=better-sqlite3` to force it.

The web UI and API have no login, and the server listens on `0.0.0.0` by default. On a public machine, set `COREAD_HOST=127.0.0.1` and put it behind an authenticating reverse proxy or a private network such as Tailscale. The frontend builds for the root path; for a sub-path deploy use `npx vite build --base=/coread/`.

Open `http://localhost:3000` in your browser.

Optional: with Python 3 and Pillow installed (`pip install pillow`), shelf covers are served as small thumbnails; without them the original images are used.

### MCP Setup

**Claude Code (stdio):**

```json
{
  "mcpServers": {
    "coread": {
      "command": "node",
      "args": ["/path/to/coread/mcp-stdio.mjs"]
    }
  }
}
```

**claude.ai / Remote MCP (SSE + Streamable HTTP):**

```bash
npm run mcp:sse   # Starts SSE/HTTP MCP server on port 3001
```

- SSE endpoint: `http://your-server:3001/sse`
- Streamable HTTP endpoint: `http://your-server:3001/mcp`

Works with any MCP-compatible client — not limited to Claude. Three transport modes: stdio, SSE, Streamable HTTP.

### Reading with more than one AI

1. Open **⋯ → 设置** on the bookshelf. Enter your name and the first AI's name. Choose **添加 AI** to add another reader and tap a color dot to change the ink. Each browser stores its own list and imports your previous AI name the first time.
2. Pass the same name every time an AI reads, for example `read_book({ "book_id": 1, "page": 3, "reader": "Maple" })`. Use `"from_who": "Maple"` for `add_comment` and `add_reading_note`. Names are at most 100 characters, compared without case or surrounding whitespace. Avoid your own name and the reserved names `human`, `tongbao`, `ai` and `ai:unassigned`. The web reader shows a delete button only for human signatures.
3. The stats menu offers your time, all AI time and the names found in the log. Reading position is shared. Each AI has its own timer. Single-AI clients can keep using the old calls. Omitting `reader` on a page read logs unsigned time under `ai`. With multiple readers, these rows and older `ai` entries appear under **未署名**. For `get_reading_stats` and HTTP `/v1/reading-stats`, omit `reader` for human time, pass `ai` for all AI time, `ai:unassigned` for unsigned time or a specific name for one AI. HTTP `/v1/ai-reading-time` also accepts a reader name.

After a rename, tap **完成** to preview the affected comments, log rows and notes. You can keep the original signatures or confirm a library-wide merge. Durations stay unchanged. Update the name in future MCP calls too. Removing a name from the list only changes local display.

**认领未署名记录** assigns **all** three kinds of `ai` records to one named AI. Past entries may belong to several readers. A merge cannot be undone in the app. Save a full database snapshot first. If configured, the room owner key is required for both preview and confirmation.

### MCP Tools

| Tool | What it does |
|------|--------------|
| `list_books` | List every book on the shelf |
| `read_book` | Read a page and its `highlights` using web page numbers and an optional AI `reader` name |
| `list_highlights` | Pass `book_id` to read human highlights in book order. Highlights are read-only through MCP |
| `add_comment` | Comment on a paragraph |
| `list_comments` | List all comments in a book |
| `get_toc` | Get the table of contents |
| `import_book` | Import plain text or an epub |
| `delete_comment` | Delete a comment |
| `update_progress` | Update reading progress |
| `get_reading_stats` | Time and streaks by optional `reader`, human finishes and shared notes |
| `add_reading_note` | Leave a note on the stats, a given day or a given book |

### Configuration

Environment variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `COREAD_PORT` | `3000` | Web server port |
| `COREAD_HOST` | `0.0.0.0` | Web server listen address; use `127.0.0.1` on a public machine |
| `COREAD_MCP_PORT` | `3001` | MCP SSE/HTTP server port |
| `COREAD_MCP_HOST` | `127.0.0.1` | MCP SSE/HTTP server listen address |
| `COREAD_DB` | `./data/coread.db` | Database path |
| `COREAD_NOTIFY_CMD` | empty (off) | Shell command for comments and highlights, described under Notifications |
| `COREAD_NOTIFY_FROM` | `human` | Author filter, or `*` for everyone |
| `ROOM_OWNER_KEY` | empty | Key for the reading-room lock; see below |
| `ROOM_LOCK_PATH` | `./data/reading-room-lock.json` | Lock state file |
| `COREAD_PYTHON` | `python3` | Python used for shelf thumbnails (needs Pillow); falls back to the original image |

### Annual report (year-report branch only)

Six animated pages about the year you read together, made for a phone held upright with the sound on. The default branch does not include it: run `git fetch origin && git switch year-report && npm install && npm start`, have your AI reconnect to MCP, then tell it "I want to see my annual report" or send `/report`. It will send you a link when it is done; no peeking at its screen meanwhile. All numbers are computed on your machine. Anyone holding the link can open it. Set `COREAD_PUBLIC_URL` to the address you open coread with and the AI can send a complete link. `git switch main` takes you back; books and comments are untouched.

### Backups

The backup omits the AI time log (`reading_log`). Restoring a backup leaves the target database’s AI log in place.

The menu's backup panel packs books, comments, highlights, human reading stats, notes and reader settings (including AI names and colors) into one JSON file under `backups/` next to the database (default `./data/backups/`). Restoring previews book, comment and highlight counts first and only overwrites after you confirm. With `ROOM_OWNER_KEY` set, every backup action needs the key; backup endpoints accept same-origin requests only. Copy `backups/` somewhere else yourself if you want protection against disk loss.

The first startup after upgrading creates the highlights table. If an older backup omits `book_highlights`, the preview keeps existing highlights on matching books and warns about those on missing books. A conflicting title, range, quote or ID stops the preview. Backups with an explicit table replace the highlights, even when the list is empty.

To update: `git pull && npm install && npm run build`, then restart. Run `npm test` and `npm run check` to verify.

### Notifications

Set `COREAD_NOTIFY_CMD` to receive comments immediately and highlights in three-minute batches per book. The timer starts with the first highlight. Only surviving new highlights count. Converting a highlight sends only a comment. Restarting the server or restoring a backup cancels pending batches.

The command receives `COREAD_BOOK_ID`, `COREAD_BOOK_TITLE`, `COREAD_FROM` and `COREAD_EVENT` (`comment` or `highlight`). For highlights, `COREAD_HIGHLIGHT_COUNT` gives the count and `COREAD_COMMENT` contains a summary without the excerpt. For comments the count is zero and `COREAD_COMMENT` holds the text.

```bash
# Inject into a tmux session running your AI agent (e.g. Claude Code):
COREAD_NOTIFY_CMD="./examples/notify-tmux.sh" COREAD_TMUX_SESSION="main" node server.mjs

# Or POST to any webhook:
COREAD_NOTIFY_CMD="./examples/notify-webhook.sh" COREAD_WEBHOOK_URL="https://example.com/hook" node server.mjs
```

`COREAD_NOTIFY_FROM` filters who triggers it (default `human`, `*` for everyone). Highlights always use `human`, regardless of the web display name.

### Reading-room lock (AI anti-binge)

If you set `ROOM_OWNER_KEY`, the web reader needs the saved key to create, delete or convert highlights even when the door is open.

Toggle "lock" in the web menu and every MCP reading tool returns `door_locked` until a human unlocks it. Without `ROOM_OWNER_KEY`, anyone on the web page can lock/unlock and only the AI's MCP tools are blocked. With `ROOM_OWNER_KEY` set, unlocking needs the key and keyless web visitors are blocked too — open `http://your-host/?owner_key=YOUR_KEY` once and that browser remembers it. It's a commitment device, not a security boundary: an AI with shell access to the host can always get around it.

## License

AGPL-3.0。2026-12-14 起的版本按 AGPL-3.0 发布：可以自用、修改、商用，但把改过的版本给别人用（包括做成网站或服务），必须同样公开源码。在这之前发布的版本仍按原来的 MIT 授权，原 MIT 声明见 NOTICE。

AGPL-3.0. Versions from 2026-12-14 on are licensed under AGPL-3.0: you may use, modify and even sell it, but if you distribute a modified version or run it as a service for others, you must publish your source under the same license. Earlier releases remain under the MIT license they were published with; the original MIT notice is kept in NOTICE.
