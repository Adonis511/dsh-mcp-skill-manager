# DSH MCP & Skill Manager

一个 DeepSeek Harness（DSH）插件：把 Cursor、VS Code、Codex、Claude Code 和 DSH 自己已经在用的 **MCP 服务器**和 **Skill** 汇总到一处，按「用户级」和「项目级」分别开关。被关闭的条目，模型真的无法使用。

![发送框工具栏中的入口](docs/images/composer-control.png)

> 截图中的 `C:\Users\•••••` 是打码后的用户名。

## 它解决什么问题

换到 DSH 之后，你在别的编辑器里配好的 MCP（`mcp.json`、`config.toml`、`.mcp.json`……）和 skill 目录不会自动被用上；反过来，想临时关掉某个 MCP 或 skill，又得去改各个工具的配置文件。

这个插件做两件事：

1. **汇总发现**：读取这些工具的公共配置文件与 skill 目录，列出每个 MCP 和 skill，以及它来自哪个文件。
2. **统一开关**：在设置页管用户级，在发送框下方的菜单里管当前项目；关闭 = 模型看不到 / 调不到。

## 功能

- 兼容 **Cursor / VS Code / Codex / Claude Code / DSH**，以及任意**自定义**路径。
- MCP 支持 JSON（`mcpServers`、VS Code 的 `servers`）与 Codex 风格 TOML。
- Skill 支持 `<目录>/<名字>/SKILL.md` 与 `<目录>/<名字>.md`，读取 frontmatter 的 `name`、`description`、`whenToUse`、`disable-model-invocation`、`user-invocable`。
- Skill 目录或文件可以是**符号链接 / 目录联接（junction）**；Windows 下也支持 `.lnk` 快捷方式（可指向 skill 目录、`SKILL.md` 或 `.md` 文件）。Linux / macOS 的符号链接同样会被跟随。
- **用户级开关**：设置页里逐条或批量启停。
- **项目级开关**：发送框工具栏的菜单里逐条启停；项目配置一旦存在，就整体取代用户级配置。
- 每个条目的**真实配置文件路径**都会显示；项目面板里项目内路径用相对路径表示。
- DSH 预设自带的 skill（`dsh-doc`、`office`……）也会列出，标注「DSH 内置」并可开关。

## 安装与启用

插件就是一个普通 bundle 包（`package.json` 里声明了 `dsh.bundle.patch` 与 `dsh.client`）。把目录链接进目标 profile，并加入该 profile 的 bundle 列表，然后重启 DSH：

```powershell
cd $HOME\.dsh\profiles\<profile>
dsh plugin --profile <profile> add "E:\dsh-plugins\dsh-mcp-skill-manager"
```

再编辑该 profile 的 `package.json`，把 `dsh-mcp-skill-manager` 追加到 `dsh.profile.bundles`：

```json
{
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-mcp-skill-manager"]
    }
  }
}
```

重启后：设置里会出现「MCP 与 Skill」；会话的发送框工具栏里会出现同名入口。

> 没有生成好的包时，也可以在插件管理页用「添加插件 → 本地目录」安装。

## 使用

### 用户级：设置页

打开 **设置 → MCP 与 Skill**。

![设置页：用户级路径](docs/images/settings-paths.png)

- 每个来源（Cursor、VS Code、Codex、Claude Code、DSH、自定义）都有两栏：**MCP 配置文件**、**Skill 目录**，一行一个路径。
- 留空表示使用内置默认值；不存在或格式不对的文件会被安静忽略，猜错默认值没有副作用。
- 「自定义」可以补充任意 MCP JSON/TOML 与 skill 目录，用于表格之外的任何工具。

![设置页：用户级开关与内置 skill](docs/images/settings-switches.png)

- 下半部分是**用户级开关**：MCP 与 Skill 分组，逐条切换；也可以「全部开启 / 全部关闭」。
- 每行显示名称、来源、只读/内置标记、描述和来源文件。

### 项目级：发送框工具栏

会话的发送框工具栏里，「工作区内修改」旁边就是入口，例如 `MCP 与 Skill 9/12`（9 个开启 / 共 12 个），有未开启条目时会带一个小圆点。

![工具栏入口](docs/images/composer-control.png)

点开菜单**向上展开**，一屏给出这个项目的全部信息：

![项目面板：配置、生效路径与 MCP](docs/images/project-panel.png)

- 顶部是项目路径和当前模式（用户级 / 项目级取代用户级）。
- `配置文件` 是插件状态文件；`项目配置位置` 指出该项目在状态文件里的键。
- `生效路径` 列出每个来源实际读取的 MCP 文件与 skill 目录；**项目内的路径显示为相对路径**（`.cursor\mcp.json`、`.dsh\skills` 等），保存时按项目根还原。
- `项目级路径` 可以就地改写当前项目的路径覆盖（同样接受相对路径）。
- 下面是 MCP 服务与 Skill 的开关列表；滚到底即可看到 Skill 分区。

![项目面板：Skill 列表](docs/images/project-panel-skills.png)

### 开关语义

| 层级 | 存放位置 | 何时生效 | 说明 |
|---|---|---|---|
| 用户级 | 状态文件 `user.disabled` | 项目没有自己的配置时 | 全机器生效 |
| 项目级 | 状态文件 `projects.<路径>.disabled` | 该项目存在任何一条配置后 | **整体取代**用户级开关，而不是合并 |

第一次在某个项目里拨动任意开关时，项目配置会以「你当前看到的用户级状态」为起点创建，所以界面不会突然跳变。点击「删除项目级配置」即回退到用户级。

## 支持的来源与默认路径

| 来源 | 默认 MCP 配置（用户级） | 默认 Skill 目录（用户级） | 项目级默认 |
|---|---|---|---|
| Cursor | `~/.cursor/mcp.json` | `~/.cursor/skills` | `.cursor/mcp.json`、`.cursor/skills` |
| VS Code | `%APPDATA%\Code\User\mcp.json` | `~/.copilot/skills` | `.vscode/mcp.json`、`.github/skills`、`.vscode/skills` |
| Codex | `~/.codex/config.toml` | `~/.codex/skills` | `.codex/config.toml`、`.codex/skills` |
| Claude Code | `~/.claude.json`、`~/.claude/mcp.json` | `~/.claude/skills` | `.mcp.json`、`.claude/skills` |
| DSH | 运行中 profile 的 `mcp` 行（由 DSH 托管） | `~/.dsh/skills`、`~/.agents/skills` | `.dsh/mcp.json`、`.dsh/skills`、`.agents/skills` |
| 自定义 | 你填写的任意路径 | 你填写的任意目录 | 同上，按项目相对路径解析 |

补充：

- Codex 的 TOML 由内置的小解析器处理，支持 `[mcp_servers.<name>]` 下的 `command`、`args`、`env`、`cwd`、`url`、`http_headers`、`enabled`。
- Claude Code 的 `~/.claude.json` 还支持按项目分组的 `projects.<路径>.mcpServers`。
- DSH 预设自带的 skill（`dsh-agent-preset/skills`）会被自动发现并标记为「DSH 内置」。

## 工作原理

### 总览

```
配置文件 / skill 目录
        │  发现 + 解析
        ▼
  Host 半（index.js）
   ├─ 状态文件  ~/.dsh/mcp-skill-manager.json
   ├─ ctx.skills.registerProvider(...)   → 对外部 skill 的目录与加载
   ├─ ctx.mcpManager.register(...)       → 对启用 MCP 的动态挂载/卸载
   ├─ ctx.tools.guard(...)               → 兜底拒绝已关闭条目的调用
   └─ POST /mcp-skill-manager/api        → 只接受已鉴权 Peer
        ▲
        │ JSON
  Client 半（client.js）
   ├─ 设置页：settings.section
   └─ 发送框工具栏：conversation.input.left
```

### 发现

Host 在每次读取或写入后按需扫描：路径按来源合并去重，同一来源同一名字以项目级为准；MCP 配置解析成统一结构（stdio 或 streamable-http），skill 只保留带合法 `name` 与 `description` 的条目。扫描结果有 3 秒缓存，状态变更会立刻失效。

### 状态文件

`~/.dsh/mcp-skill-manager.json`（`$DSH_HOME` 决定位置）保存路径覆盖和禁用列表，写入采用临时文件 + 原子重命名：

```json
{
  "version": 1,
  "user": {
    "paths": { "mcp": { "custom": [] }, "skills": { "custom": [] } },
    "disabled": { "mcp": ["mcp:cursor:blender"], "skills": [] }
  },
  "projects": {
    "e:\\temp": {
      "path": "E:\\temp",
      "paths": { "mcp": {}, "skills": {} },
      "disabled": { "mcp": ["mcp:vscode:figma"], "skills": [] }
    }
  }
}
```

条目 id 形如 `mcp:<来源>:<名字>` / `skills:<来源>:<名字>`。路径覆盖为空表示「用默认值」。项目内路径在 API 层以相对路径呈现，落盘前还原为绝对路径。

### MCP：注册与项目隔离

- 只把**当前生效**的 MCP 注册给 `ctx.mcpManager`，服务名统一加 `msm_<来源缩写>_` 前缀，避免与 DSH 自己的服务器重名。
- MCP 管理器是进程级单实例，所以注册集跟随**最近一次进入模型步骤的会话所属项目**：切换项目时，别的项目的服务器会被真正注销，模型上下文里也就不会出现。
- 关闭的 MCP 不会注册，工具根本不存在；另外注册了全局 `ctx.tools.guard`，对 `mcp__<server>__*` 的迟到调用再拒绝一次。
- DSH profile 自己声明的 MCP（`mcp` 行）由 DSH 管理：插件只列出并拦截调用，不会去启动/停止它们。

### Skill：提供、影子与拦截

- 外部目录里的 skill 通过 `ctx.skills.registerProvider` 提供，读取 frontmatter 与正文，资源基准指向 skill 目录。
- 被关闭的文件型 skill：插件返回一个 **rank 0、`modelInvocable`/`userInvocable` 均为 false 的影子条目**。它在同名解析中胜出，于是会话目录里看不到、`skill` 工具拒载、`/名字` 也不会触发。
- DSH 预设内置的 skill 位于更近的预设作用域，影子条目赢不了同名解析：它们仍会出现在模型目录里，但 `skill` 工具调用会被 guard 拒绝。
- `/名字` 的显式调用对「文件型已关闭 skill」同样被影子条目挡住；对预设内置 skill，这是用户主动输入，会照常注入（见限制）。

### 前后端通信

Client 不与 Harness 内部服务直接耦合：它向 `POST /mcp-skill-manager/api` 发送 `{ op, ... }`，路由以 `auth: 'required'` 注册在 Host 的 `ctx.webServer` 上，只接受已鉴权的同源请求。所有写操作都返回完整的 `describe` 结果，界面无需二次请求。

## 设计上的取舍与限制

- **MCP 是全局单实例**：一个进程同一时刻只挂一套项目级 MCP；另一个项目的会话在它下一次模型步骤前会切回自己的项目。
- **项目级 MCP 切换会重启子进程**：关掉再打开，对应 MCP 会重新连接。
- **内置 skill 无法从目录移除**：它们由预设作用域提供，关闭只保证模型无法通过 `skill` 工具加载；用户手动 `/名字` 属于显式操作，仍会注入。
- **只做一层发现**：skill 仅识别 `<root>/<name>/SKILL.md` 与 `<root>/<name>.md`；不递归子目录（符号链接和 Windows 快捷方式会被解析到目标后按同样规则识别，不会继续向下递归）。
- **Codex TOML 是子集**：只解析 MCP 必需的部分，其它 TOML 特性忽略。
- **默认全部开启**：装好后会立即挂载现有 MCP；如果不想跑某些服务，先「全部关闭」再按需打开。

## 文件结构

```
dsh-mcp-skill-manager/
├── index.js              # Host：发现/解析、状态、skill provider、MCP 注册、guard、HTTP API
├── client.js             # Client：设置页 + 发送框工具栏菜单
├── cordis.patch.yml      # bundle 插入行
├── package.json          # bundle 清单 + dsh.client 声明
├── icon.svg              # 插件图标
├── locale/               # 插件页标题/描述（en、zh）
├── docs/DETAIL.md        # 插件详情页
└── docs/images/          # README 截图
```

`index.js` 是纯 ESM、只依赖 Node 内置模块；`client.js` 走 Harness 的浏览器模块表（只 `require('react')` / `require('react-dom')`），因此不需要构建步骤。
