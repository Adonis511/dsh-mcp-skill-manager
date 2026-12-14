# MCP & skill manager

One place to see and steer the skills and MCP servers your other coding tools already
configure. The plugin reads the well-known configuration files of Cursor, VS Code,
Codex, Claude Code and DeepSeek Harness, presents every skill and MCP server it finds,
and switches them per user or per project.

## What it reads

| Source | MCP configuration | Skill directories |
|---|---|---|
| Cursor | `~/.cursor/mcp.json`, `<project>/.cursor/mcp.json` | `~/.cursor/skills`, `<project>/.cursor/skills` |
| VS Code | `<APPDATA>/Code/User/mcp.json`, `<project>/.vscode/mcp.json` | `~/.copilot/skills`, `<project>/.github/skills`, `<project>/.vscode/skills` |
| Codex | `~/.codex/config.toml` (`[mcp_servers.*]`), `<project>/.codex/config.toml` | `~/.codex/skills`, `<project>/.codex/skills` |
| Claude Code | `~/.claude.json`, `~/.claude/mcp.json`, `<project>/.mcp.json` | `~/.claude/skills`, `<project>/.claude/skills` |
| DeepSeek Harness | the live `mcp` row of the running profile | `~/.dsh/skills`, `~/.agents/skills`, `<project>/.dsh/skills`, `<project>/.agents/skills` |
| Custom | any extra `mcpServers` / `servers` JSON or Codex-style TOML file | any extra skill root |

Every one of those paths is editable in **Settings → MCP & skill manager**, for the
user level and for the current project. The **Custom** group accepts any additional
paths, so a source the table does not list costs one line. Missing files or directories
are simply ignored, so a wrong default guess costs nothing. Skills are discovered as
`<root>/<name>/SKILL.md` bundles or `<root>/<name>.md` flat files, with the same
frontmatter (`name`, `description`, `whenToUse`) that DSH itself understands. Symbolic
links and directory junctions are followed on every platform, and Windows `.lnk` shortcuts
whose target is a skill directory, a `SKILL.md`, or a `.md` file are resolved too.

## How switching works

* **User level** (Settings) stores a disabled list for the whole machine. Everything
  found under the user paths is enabled unless you switch it off.
* **Project level** is the control in the composer tool row, beside the permission
  preset. Its menu opens upward and lists the effective paths, the configuration file
  and every skill and MCP server, so the whole project view is one panel. It stores
  its disabled list and its own path overrides per project. As soon
  as a project has its own configuration, it replaces the user configuration for that
  project: the project's disabled list is the only one that applies. Switch one entry
  and the project configuration is created from the state you are looking at, so the
  visible result never jumps. A button restores the user configuration.
* Disabling is real, not cosmetic. A disabled MCP server is never registered with the
  MCP manager, so its tools do not exist at all; an MCP tool call that nevertheless
  arrives is denied by a tool guard. A disabled skill is hidden from the model
  catalog and a `skill` load (including a `/name` gesture) is denied.

## Limits

* MCP servers of the running DSH profile are owned by DSH itself; the plugin can only
  block their tools, not start or stop them.
* MCP registration is one global fleet. A server that some other project enables is
  registered process-wide, and the per-project guard is what keeps it unusable
  elsewhere.
* Codex TOML is read with a small dedicated parser: `[mcp_servers.<name>]` tables with
  `command`, `args`, `env`, `url`, `http_headers`, `cwd` and `enabled` are supported;
  unrelated TOML features are ignored.
* Skill invocation policy from DSH frontmatter is honoured for skills the plugin
  provides; disabling a skill always wins over its frontmatter.
