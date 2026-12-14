/**
 * MCP & skill manager — Host half.
 *
 * Reads the MCP configuration files and skill directories that Cursor, VS Code,
 * Codex, Claude Code and DeepSeek Harness already use, keeps one plugin-owned
 * state file with the user-level and per-project switches, publishes the
 * external skills through `ctx.skills`, registers the enabled MCP servers with
 * `ctx.mcpManager`, and enforces every switch with a global tool guard plus
 * model-invocation shadow candidates for skills the built-in provider owns.
 *
 * The Client half talks to this file through one authenticated HTTP route, so
 * the plugin needs no generated Remote code and no profile configuration.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'

export const name = 'mcp-skill-manager'

/** Services the plugin cannot work without. */
export const inject = ['webServer', 'skills', 'tools', 'agents', 'workingDirectory']

const SOURCES = ['cursor', 'vscode', 'codex', 'claude', 'dsh', 'custom']
const KINDS = ['mcp', 'skills']
const STATE_VERSION = 1
const API_PREFIX = '/mcp-skill-manager'
const DISCOVERY_TTL_MS = 3000
const MAX_BODY_BYTES = 1024 * 1024

const SOURCE_LABELS = {
  cursor: 'Cursor',
  vscode: 'VS Code',
  codex: 'Codex',
  claude: 'Claude Code',
  dsh: 'DSH',
  custom: 'Custom',
}

const SOURCE_TAGS = { cursor: 'cur', vscode: 'vsc', codex: 'cod', claude: 'cld', dsh: 'dsh', custom: 'cus' }

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** Current user's home directory. */
function homeDir() {
  return os.homedir()
}

/** Harness home: `$DSH_HOME`, otherwise `~/.dsh`. */
function dshHome() {
  return process.env.DSH_HOME || path.join(homeDir(), '.dsh')
}

/** The plugin-owned state file. */
function stateFilePath() {
  return path.join(dshHome(), 'mcp-skill-manager.json')
}

/** VS Code's per-user data directory, best effort per platform. */
function vscodeUserDir() {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(homeDir(), 'AppData', 'Roaming')
    return path.join(appData, 'Code', 'User')
  }
  if (process.platform === 'darwin') {
    return path.join(homeDir(), 'Library', 'Application Support', 'Code', 'User')
  }
  const config = process.env.XDG_CONFIG_HOME || path.join(homeDir(), '.config')
  return path.join(config, 'Code', 'User')
}

/** Default paths for one level. Keys are source ids; empty lists mean "nothing". */
function defaultPaths(level, projectRoot) {
  const home = homeDir()
  const project = projectRoot || ''
  if (level === 'user') {
    return {
      mcp: {
        cursor: [path.join(home, '.cursor', 'mcp.json')],
        vscode: [path.join(vscodeUserDir(), 'mcp.json')],
        codex: [path.join(home, '.codex', 'config.toml')],
        claude: [path.join(home, '.claude.json'), path.join(home, '.claude', 'mcp.json')],
        dsh: [],
        custom: [],
      },
      skills: {
        cursor: [path.join(home, '.cursor', 'skills')],
        vscode: [path.join(home, '.copilot', 'skills')],
        codex: [path.join(home, '.codex', 'skills')],
        claude: [path.join(home, '.claude', 'skills')],
        dsh: [path.join(home, '.dsh', 'skills'), path.join(home, '.agents', 'skills')],
        custom: [],
      },
    }
  }
  return {
    mcp: {
      cursor: project ? [path.join(project, '.cursor', 'mcp.json')] : [],
      vscode: project ? [path.join(project, '.vscode', 'mcp.json')] : [],
      codex: project ? [path.join(project, '.codex', 'config.toml')] : [],
      claude: project ? [path.join(project, '.mcp.json')] : [],
      dsh: project ? [path.join(project, '.dsh', 'mcp.json')] : [],
      custom: [],
    },
    skills: {
      cursor: project ? [path.join(project, '.cursor', 'skills')] : [],
      vscode: project
        ? [path.join(project, '.github', 'skills'), path.join(project, '.vscode', 'skills')]
        : [],
      codex: project ? [path.join(project, '.codex', 'skills')] : [],
      claude: project ? [path.join(project, '.claude', 'skills')] : [],
      dsh: project
        ? [path.join(project, '.dsh', 'skills'), path.join(project, '.agents', 'skills')]
        : [],
      custom: [],
    },
  }
}

/** Roots the built-in filesystem provider already owns at each level. */
function nativeSkillRoots(level, projectRoot) {
  const home = homeDir()
  if (level === 'user') {
    return [path.join(home, '.dsh', 'skills'), path.join(home, '.agents', 'skills')]
  }
  if (!projectRoot) return []
  return [path.join(projectRoot, '.dsh', 'skills'), path.join(projectRoot, '.agents', 'skills')]
}

/** Bundled skill roots shipped with the standard preset, when they can be located. */
function builtinSkillRoots() {
  const candidates = []
  const install = process.env.DSH_INSTALL_DIR
  if (typeof install === 'string' && install !== '') {
    candidates.push(path.join(install, 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills'))
  }
  const entry = process.argv[1]
  if (typeof entry === 'string' && entry !== '') {
    const root = path.dirname(path.dirname(path.resolve(entry)))
    candidates.push(path.join(root, 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills'))
  }
  const roots = []
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isDirectory() && !roots.some((known) => samePath(known, candidate))) {
        roots.push(path.resolve(candidate))
      }
    } catch {
      // not installed here
    }
  }
  return roots
}

/** Case-folded absolute path used as a state key and for comparisons. */
function normKey(value) {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Whether two paths name the same location. */
function samePath(left, right) {
  return normKey(left) === normKey(right)
}

/** Nearest ancestor containing `.git`, or the directory itself. */
function projectRootOf(cwd) {
  if (!cwd) return undefined
  const start = path.resolve(cwd)
  let current = start
  for (;;) {
    try {
      if (fs.existsSync(path.join(current, '.git'))) return current
    } catch {
      // fall through to the parent
    }
    const parent = path.dirname(current)
    if (parent === current) return start
    current = parent
  }
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** Long-lived plugin state, one object shared by the Host half. */
const runtime = {
  state: undefined,
  mtimeMs: 0,
  writeAt: 0,
  /** Project whose MCP servers are registered: the last Agent that took a step. */
  activeProject: undefined,
  discovery: new Map(),
  registered: new Map(),
  registrationIds: new Map(),
  nativeServers: [],
  diagnostics: [],
  mcpManager: undefined,
  providerControl: undefined,
  logger: console,
}

/** Empty path bag. */
function emptyPaths() {
  const bag = { mcp: {}, skills: {} }
  for (const kind of KINDS) for (const source of SOURCES) bag[kind][source] = []
  return bag
}

/** Empty state. */
function emptyState() {
  return {
    version: STATE_VERSION,
    user: { paths: emptyPaths(), disabled: { mcp: [], skills: [] } },
    projects: {},
  }
}

/** Coerce a stored value into a string list. */
function stringList(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item) => typeof item === 'string' && item.trim() !== '').map((item) => item.trim()))]
}

/** Normalize one paths bag, keeping only known keys. */
function normalizePaths(value) {
  const bag = emptyPaths()
  if (value === null || typeof value !== 'object') return bag
  for (const kind of KINDS) {
    const section = value[kind]
    if (section === null || typeof section !== 'object') continue
    for (const source of SOURCES) bag[kind][source] = stringList(section[source])
  }
  return bag
}

/** Normalize one disabled bag. */
function normalizeDisabled(value) {
  const bag = { mcp: [], skills: [] }
  if (value === null || typeof value !== 'object') return bag
  for (const kind of KINDS) bag[kind] = stringList(value[kind])
  return bag
}

/** Resolve Client-supplied project paths: relative entries are inside the project. */
function resolveProjectPaths(value, projectRoot) {
  if (value === null || typeof value !== 'object') return value
  const resolved = { mcp: {}, skills: {} }
  for (const kind of KINDS) {
    const section = value[kind]
    for (const source of SOURCES) {
      const list = section !== null && typeof section === 'object' ? section[source] : undefined
      if (!Array.isArray(list)) continue
      resolved[kind][source] = list
        .filter((item) => typeof item === 'string' && item.trim() !== '')
        .map((item) => {
          const trimmed = item.trim()
          return path.isAbsolute(trimmed) ? trimmed : path.resolve(projectRoot, trimmed)
        })
    }
  }
  return resolved
}

/** Normalize a parsed state document, tolerating hand edits. */
function normalizeState(value) {
  const state = emptyState()
  if (value === null || typeof value !== 'object') return state
  state.user = {
    paths: normalizePaths(value.user?.paths),
    disabled: normalizeDisabled(value.user?.disabled),
  }
  const projects = value.projects
  if (projects !== null && typeof projects === 'object') {
    for (const [rawKey, rawProject] of Object.entries(projects)) {
      if (rawProject === null || typeof rawProject !== 'object') continue
      const key = normKey(rawKey)
      state.projects[key] = {
        path: typeof rawProject.path === 'string' && rawProject.path !== '' ? rawProject.path : rawKey,
        paths: normalizePaths(rawProject.paths),
        disabled: normalizeDisabled(rawProject.disabled),
        explicitPaths: rawProject.explicitPaths === true,
      }
    }
  }
  return state
}

/** Read the state file, refreshing the shared cache when it changed on disk. */
function readState(force = false) {
  const file = stateFilePath()
  let stat
  try {
    stat = fs.statSync(file)
  } catch {
    if (force || runtime.state === undefined) {
      runtime.state = emptyState()
      runtime.mtimeMs = 0
      invalidateDiscovery()
    }
    return runtime.state
  }
  if (!force && runtime.state !== undefined && stat.mtimeMs === runtime.mtimeMs) return runtime.state
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    runtime.state = normalizeState(parsed)
  } catch (error) {
    runtime.logger.warn?.(`mcp-skill-manager: cannot read ${file}: ${error.message}`)
    runtime.state = runtime.state ?? emptyState()
  }
  runtime.mtimeMs = stat.mtimeMs
  invalidateDiscovery()
  return runtime.state
}

/** Persist the state file atomically and refresh caches. */
function writeState(state) {
  const file = stateFilePath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, file)
  try {
    runtime.mtimeMs = fs.statSync(file).mtimeMs
  } catch {
    runtime.mtimeMs = Date.now()
  }
  runtime.writeAt = Date.now()
  runtime.state = state
  invalidateDiscovery()
  runtime.providerControl?.invalidate?.()
}

/** Drop every cached discovery result. */
function invalidateDiscovery() {
  runtime.discovery.clear()
}

/** Ensure one project record exists. */
function ensureProject(state, projectPath) {
  const key = normKey(projectPath)
  if (state.projects[key] === undefined) {
    state.projects[key] = {
      path: path.resolve(projectPath),
      paths: emptyPaths(),
      disabled: { mcp: [], skills: [] },
      explicitPaths: false,
    }
  }
  return state.projects[key]
}

/** Effective path list for one kind/source at one level. */
function effectivePaths(state, level, kind, source, projectRoot) {
  const defaults = defaultPaths(level, projectRoot)
  if (level === 'user') {
    const configured = state.user.paths?.[kind]?.[source]
    return configured !== undefined && configured.length > 0 ? configured : defaults[kind][source]
  }
  const project = projectRoot ? state.projects[normKey(projectRoot)] : undefined
  const configured = project?.paths?.[kind]?.[source]
  return configured !== undefined && configured.length > 0 ? configured : defaults[kind][source]
}

// ---------------------------------------------------------------------------
// Config parsers
// ---------------------------------------------------------------------------

/** Strip a UTF-8 BOM. */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/** Read a text file, or undefined when it cannot be read. */
function readTextFile(file) {
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile()) return undefined
    return stripBom(fs.readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

/** Decode a JSON string value from TOML, trusting the caller's quoting. */
function tomlString(raw) {
  const trimmed = raw.trim()
  if (trimmed.length >= 2 && (trimmed.startsWith('"') || trimmed.startsWith("'"))) {
    const quote = trimmed[0]
    if (trimmed.endsWith(quote)) {
      const inner = trimmed.slice(1, -1)
      if (quote === "'") return inner
      return inner
        .replace(/\\n/g, '\n')
        .replace(/\\t/g, '\t')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
    }
  }
  return trimmed
}

/** Split a TOML array of strings on top-level commas. */
function splitTomlList(text) {
  const parts = []
  let current = ''
  let quote = ''
  for (const char of text) {
    if (quote !== '') {
      current += char
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    if (char === ',') {
      if (current.trim() !== '') parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current.trim() !== '') parts.push(current)
  return parts
}

/** Split a TOML dotted key path, honouring quoted segments. */
function splitTomlPath(text) {
  const parts = []
  let current = ''
  let quote = ''
  for (const char of text) {
    if (quote !== '') {
      if (char === quote) quote = ''
      else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '.') {
      parts.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  if (current.trim() !== '') parts.push(current.trim())
  return parts.map((part) => part.replace(/\s+/g, ' ').trim())
}

/** Parse a TOML value into a JS value, best effort. */
function tomlValue(raw) {
  const value = raw.trim()
  if (value.startsWith('[') && value.endsWith(']')) {
    return splitTomlList(value.slice(1, -1)).map((part) => tomlValue(part))
  }
  if (value.startsWith('{') && value.endsWith('}')) {
    const table = {}
    for (const pair of splitTomlList(value.slice(1, -1))) {
      const index = pair.indexOf('=')
      if (index < 0) continue
      const key = tomlString(pair.slice(0, index)).trim()
      if (key !== '') table[key] = tomlValue(pair.slice(index + 1))
    }
    return table
  }
  if (value === 'true') return true
  if (value === 'false') return false
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value)
  return tomlString(value)
}

/**
 * Extract `[mcp_servers.<name>]` tables from a Codex `config.toml`.
 * Only the subset Codex uses for MCP servers is understood.
 */
function parseCodexToml(text) {
  const servers = {}
  let table = null
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].replace(/\s+#.*$/, '').trim()
    if (line === '' || line.startsWith('#')) continue
    const header = /^\[(.*)\]$/.exec(line)
    if (header) {
      const parts = splitTomlPath(header[1]).filter((part) => part !== '')
      if (parts[0] === 'mcp_servers' && parts.length >= 2) {
        if (parts.length === 2) {
          servers[parts[1]] = servers[parts[1]] ?? {}
          table = servers[parts[1]]
        } else if (parts[2] === 'env' || parts[2] === 'http_headers') {
          const target = servers[parts[1]] ?? (servers[parts[1]] = {})
          target[parts[2]] = target[parts[2]] ?? {}
          table = target[parts[2]]
        } else {
          table = null
        }
      } else {
        table = null
      }
      continue
    }
    if (table === null) continue
    const indexOfEquals = line.indexOf('=')
    if (indexOfEquals < 0) continue
    const key = tomlString(line.slice(0, indexOfEquals)).trim()
    if (key === '') continue
    table[key] = tomlValue(line.slice(indexOfEquals + 1))
  }
  return servers
}

/** Turn one raw MCP server object into a normalized transport description. */
function normalizeMcpServer(name, raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const url = typeof raw.url === 'string' ? raw.url : undefined
  const type = typeof raw.type === 'string' ? raw.type.toLowerCase() : undefined
  const command = typeof raw.command === 'string' ? raw.command : undefined
  if (url !== undefined && url !== '') {
    const headers = raw.headers ?? raw.http_headers
    return {
      name,
      transport: 'streamable-http',
      url,
      headers: isPlainObject(headers) ? stringRecord(headers) : {},
    }
  }
  if (command !== undefined && command !== '') {
    const head = splitCommandLine(command)
    return {
      name,
      transport: 'stdio',
      command: head.command,
      args: [
        ...head.args,
        ...(Array.isArray(raw.args) ? raw.args.filter((item) => typeof item === 'string') : []),
      ],
      env: isPlainObject(raw.env) ? stringRecord(raw.env) : {},
      cwd: typeof raw.cwd === 'string' && raw.cwd !== '' ? raw.cwd : undefined,
    }
  }
  if (type === 'http' || type === 'streamable-http' || type === 'sse') return undefined
  return undefined
}

/**
 * Split a command string into an executable and leading arguments. Several MCP
 * clients accept `"command": "npx -y pkg"`; a real executable never contains
 * spaces, so the first token is the program.
 */
function splitCommandLine(command) {
  const tokens = []
  let current = ''
  let quote = ''
  for (const char of command.trim()) {
    if (quote !== '') {
      if (char === quote) quote = ''
      else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (/\s/.test(char)) {
      if (current !== '') {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += char
  }
  if (current !== '') tokens.push(current)
  if (tokens.length <= 1) return { command: command.trim(), args: [] }
  return { command: tokens[0], args: tokens.slice(1) }
}

/** Whether a value is a plain object record. */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Keep only string-valued entries of a record. */
function stringRecord(value) {
  const record = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') record[key] = item
  }
  return record
}

/**
 * Parse one MCP configuration file.
 * Accepts Cursor/Claude `mcpServers`, VS Code `servers`, and Codex TOML.
 * Returns `{ servers, projectScoped }`, where projectScoped holds the entries
 * Claude Code keeps under `projects.<path>.mcpServers`.
 */
function parseMcpFile(file, text) {
  if (/\.toml$/i.test(file)) {
    const servers = parseCodexToml(text)
    return { servers, projectScoped: {} }
  }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return { servers: {}, projectScoped: {} }
  }
  if (!isPlainObject(data)) return { servers: {}, projectScoped: {} }
  const map = isPlainObject(data.mcpServers) ? data.mcpServers : isPlainObject(data.servers) ? data.servers : {}
  const servers = {}
  for (const [serverName, raw] of Object.entries(map)) {
    const normalized = normalizeMcpServer(serverName, raw)
    if (normalized !== undefined) servers[serverName] = normalized
  }
  const projectScoped = {}
  if (isPlainObject(data.projects)) {
    for (const [projectPath, projectValue] of Object.entries(data.projects)) {
      if (!isPlainObject(projectValue) || !isPlainObject(projectValue.mcpServers)) continue
      const scoped = {}
      for (const [serverName, raw] of Object.entries(projectValue.mcpServers)) {
        const normalized = normalizeMcpServer(serverName, raw)
        if (normalized !== undefined) scoped[serverName] = normalized
      }
      if (Object.keys(scoped).length > 0) projectScoped[projectPath] = scoped
    }
  }
  return { servers, projectScoped }
}

// ---------------------------------------------------------------------------
// Skill files
// ---------------------------------------------------------------------------

/** Strict boolean reader for skill frontmatter. */
function readFrontmatterBoolean(value) {
  if (typeof value !== 'string') return undefined
  const text = value.trim().toLowerCase()
  if (text === 'true' || text === 'yes' || text === 'on' || text === '1') return true
  if (text === 'false' || text === 'no' || text === 'off' || text === '0') return false
  return undefined
}

/** Parse the leading YAML frontmatter of a skill file. */
function parseFrontmatter(text) {
  const normalized = text.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return undefined
  const end = normalized.indexOf('\n---', 4)
  if (end < 0) return undefined
  const block = normalized.slice(4, end)
  const body = normalized.slice(end + 4).replace(/^\n/, '')
  const fields = {}
  for (const line of block.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (match === null) continue
    const key = match[1]
    let value = match[2].trim()
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.endsWith(value[0])) {
      value = value.slice(1, -1)
    }
    fields[key] = value
  }
  return { fields, body }
}

/** Validate a kebab-case skill name. */
function isSkillName(value) {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

/** Read one skill file into a discovery record, or undefined when invalid. */
function readSkillFile(file, skillDir, root, nameFromFile) {
  const text = readTextFile(file)
  if (text === undefined) return undefined
  const parsed = parseFrontmatter(text)
  if (parsed === undefined) return undefined
  const name = typeof parsed.fields.name === 'string' && parsed.fields.name !== '' ? parsed.fields.name : nameFromFile
  if (!isSkillName(name)) return undefined
  const description = parsed.fields.description
  if (typeof description !== 'string' || description.trim() === '') return undefined
  const modelFlag = readFrontmatterBoolean(parsed.fields['disable-model-invocation'])
  const userFlag = readFrontmatterBoolean(parsed.fields['user-invocable'])
  return {
    name,
    description: description.trim(),
    whenToUse: typeof parsed.fields.whenToUse === 'string' ? parsed.fields.whenToUse : undefined,
    modelInvocable: modelFlag !== true,
    userInvocable: userFlag !== false,
    body: parsed.body,
    file,
    dir: skillDir,
    root,
  }
}

// ---------------------------------------------------------------------------
// Symbolic links, junctions and Windows shortcuts
// ---------------------------------------------------------------------------

const LNK_HEADER_SIZE = 0x4c
const LNK_CLSID = Buffer.from([
  0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
])
const LNK_FLAG_HAS_ID_LIST = 0x01
const LNK_FLAG_HAS_LINK_INFO = 0x02
const LNK_FLAG_HAS_NAME = 0x04
const LNK_FLAG_HAS_RELATIVE_PATH = 0x08
const LNK_FLAG_HAS_WORKING_DIR = 0x10
const LNK_FLAG_HAS_ARGUMENTS = 0x20
const LNK_FLAG_HAS_ICON_LOCATION = 0x40
const LNK_FLAG_IS_UNICODE = 0x80
const LNK_ENV_BLOCK_SIGNATURE = 0xa0000001
const LNK_ENV_BLOCK_SIZE = 788
const shortcutCache = new Map()

/** Read a NUL-terminated single-byte string at an offset. */
function readAnsiString(buffer, offset) {
  if (offset < 0 || offset >= buffer.length) return undefined
  const end = buffer.indexOf(0, offset)
  return buffer.toString('latin1', offset, end < 0 ? buffer.length : end)
}

/** Read a NUL-terminated UTF-16LE string at an offset. */
function readUnicodeString(buffer, offset) {
  if (offset < 0 || offset + 1 >= buffer.length) return undefined
  let end = offset
  while (end + 1 < buffer.length && (buffer[end] !== 0 || buffer[end + 1] !== 0)) end += 2
  return buffer.toString('utf16le', offset, end)
}

/** Append a CommonPathSuffix to a base path. */
function joinShortcutPath(base, suffix) {
  if (base === undefined || base === '') return suffix === undefined || suffix === '' ? undefined : suffix
  if (suffix === undefined || suffix === '') return base
  if (/[\\/]$/.test(base) || /^[\\/]/.test(suffix)) return base + suffix
  return `${base}\\${suffix}`
}

/** Read one StringData field and return its value and the next offset. */
function readLinkStringData(buffer, offset, unicode) {
  if (offset + 2 > buffer.length) return undefined
  const count = buffer.readUInt16LE(offset)
  const start = offset + 2
  const end = unicode ? start + count * 2 : start + count
  if (end > buffer.length) return undefined
  const value = unicode ? buffer.toString('utf16le', start, end) : buffer.toString('latin1', start, end)
  return { value, next: end }
}

/** Extract the target from a LinkInfo structure. */
function parseLinkInfo(buffer, start) {
  if (start + 28 > buffer.length) return undefined
  const size = buffer.readUInt32LE(start)
  if (size < 28 || start + size > buffer.length) return undefined
  const headerSize = buffer.readUInt32LE(start + 4)
  const flags = buffer.readUInt32LE(start + 8)
  const localBasePathOffset = buffer.readUInt32LE(start + 16)
  const commonNetworkRelativeLinkOffset = buffer.readUInt32LE(start + 20)
  const commonPathSuffixOffset = buffer.readUInt32LE(start + 24)
  let localBasePathUnicodeOffset = 0
  let commonPathSuffixUnicodeOffset = 0
  if (headerSize >= 0x24 && start + 36 <= buffer.length) {
    localBasePathUnicodeOffset = buffer.readUInt32LE(start + 28)
    commonPathSuffixUnicodeOffset = buffer.readUInt32LE(start + 32)
  }
  if ((flags & 0x01) !== 0) {
    let base
    if (localBasePathUnicodeOffset !== 0) base = readUnicodeString(buffer, start + localBasePathUnicodeOffset)
    if (base === undefined && localBasePathOffset !== 0) base = readAnsiString(buffer, start + localBasePathOffset)
    let suffix
    if (commonPathSuffixUnicodeOffset !== 0) suffix = readUnicodeString(buffer, start + commonPathSuffixUnicodeOffset)
    if (suffix === undefined && commonPathSuffixOffset !== 0) suffix = readAnsiString(buffer, start + commonPathSuffixOffset)
    const target = joinShortcutPath(base, suffix)
    if (target !== undefined) return target
  }
  if ((flags & 0x02) !== 0 && commonNetworkRelativeLinkOffset !== 0) {
    const networkStart = start + commonNetworkRelativeLinkOffset
    if (networkStart + 20 <= buffer.length) {
      const networkSize = buffer.readUInt32LE(networkStart)
      const netNameOffset = buffer.readUInt32LE(networkStart + 8)
      let netNameUnicodeOffset = 0
      if (networkSize >= 0x1c && networkStart + 28 <= buffer.length) {
        netNameUnicodeOffset = buffer.readUInt32LE(networkStart + 20)
      }
      let netName
      if (netNameUnicodeOffset !== 0) netName = readUnicodeString(buffer, networkStart + netNameUnicodeOffset)
      if (netName === undefined && netNameOffset !== 0) netName = readAnsiString(buffer, networkStart + netNameOffset)
      let suffix
      if (commonPathSuffixUnicodeOffset !== 0) suffix = readUnicodeString(buffer, start + commonPathSuffixUnicodeOffset)
      if (suffix === undefined && commonPathSuffixOffset !== 0) suffix = readAnsiString(buffer, start + commonPathSuffixOffset)
      const target = joinShortcutPath(netName, suffix)
      if (target !== undefined) return target
    }
  }
  return undefined
}

/** Expand %VAR% references in an environment-variable target block. */
function expandEnvironmentPath(value) {
  return value.replace(/%([^%]+)%/g, (match, name) => {
    const key = Object.keys(process.env).find((candidate) => candidate.toLowerCase() === name.toLowerCase())
    return key === undefined ? match : (process.env[key] ?? '')
  })
}

/** First candidate path that exists on disk. */
function firstExistingPath(candidates) {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate === '') continue
    try {
      fs.statSync(candidate)
      return path.resolve(candidate)
    } catch {
      // try the next representation
    }
  }
  return candidates.find((candidate) => typeof candidate === 'string' && candidate !== '')
}

/** Parse a Windows .lnk file (MS-SHLLINK) without external tools. */
function parseShortcutTarget(file) {
  let buffer
  try {
    buffer = fs.readFileSync(file)
  } catch {
    return undefined
  }
  if (buffer.length < LNK_HEADER_SIZE || buffer.readUInt32LE(0) !== LNK_HEADER_SIZE) return undefined
  if (!buffer.subarray(4, 20).equals(LNK_CLSID)) return undefined
  const flags = buffer.readUInt32LE(20)
  const unicode = (flags & LNK_FLAG_IS_UNICODE) !== 0
  let offset = LNK_HEADER_SIZE
  if ((flags & LNK_FLAG_HAS_ID_LIST) !== 0) {
    if (offset + 2 > buffer.length) return undefined
    offset += 2 + buffer.readUInt16LE(offset)
  }
  const candidates = []
  if ((flags & LNK_FLAG_HAS_LINK_INFO) !== 0) {
    if (offset + 4 > buffer.length) return undefined
    const linkInfoSize = buffer.readUInt32LE(offset)
    if (linkInfoSize < 4 || offset + linkInfoSize > buffer.length) return undefined
    const linkInfoTarget = parseLinkInfo(buffer, offset)
    if (linkInfoTarget !== undefined) candidates.push(linkInfoTarget)
    offset += linkInfoSize
  }
  for (const flag of [LNK_FLAG_HAS_NAME, LNK_FLAG_HAS_RELATIVE_PATH, LNK_FLAG_HAS_WORKING_DIR, LNK_FLAG_HAS_ARGUMENTS, LNK_FLAG_HAS_ICON_LOCATION]) {
    if ((flags & flag) === 0) continue
    const field = readLinkStringData(buffer, offset, unicode)
    if (field === undefined) return undefined
    if (flag === LNK_FLAG_HAS_RELATIVE_PATH && field.value !== '') {
      candidates.push(path.resolve(path.dirname(file), field.value))
    }
    offset = field.next
  }
  while (offset + 4 <= buffer.length) {
    const blockSize = buffer.readUInt32LE(offset)
    if (blockSize < 4 || offset + blockSize > buffer.length) break
    if (offset + 8 <= buffer.length) {
      const signature = buffer.readUInt32LE(offset + 4)
      if (signature === LNK_ENV_BLOCK_SIGNATURE && blockSize >= LNK_ENV_BLOCK_SIZE) {
        const raw = buffer.toString('utf16le', offset + 268, offset + 268 + 520)
        const end = raw.indexOf('\u0000')
        const value = end < 0 ? raw : raw.slice(0, end)
        if (value !== '') candidates.push(expandEnvironmentPath(value))
      }
    }
    offset += blockSize
  }
  return firstExistingPath(candidates)
}

/** Ask Windows' own shortcut API when the binary parser cannot resolve a link. */
function resolveShortcutWithShell(file, stat) {
  if (process.platform !== 'win32') return undefined
  const key = normKey(file)
  const stamp = stat === undefined ? 0 : stat.mtimeMs
  const cached = shortcutCache.get(key)
  if (cached !== undefined && cached.stamp === stamp) return cached.value
  let value
  try {
    const script = [
      '$ErrorActionPreference = "Stop"',
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '$shell = New-Object -ComObject WScript.Shell',
      '$shortcut = $shell.CreateShortcut($env:MSM_LNK_PATH)',
      'if ($shortcut.TargetPath) { [Console]::Out.Write($shortcut.TargetPath) }',
    ].join('; ')
    const result = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        env: { ...process.env, MSM_LNK_PATH: file },
        encoding: 'utf8',
        timeout: 8000,
        windowsHide: true,
      },
    )
    const output = typeof result.stdout === 'string' ? result.stdout.trim() : ''
    if (result.status === 0 && output !== '') {
      try {
        fs.statSync(output)
        value = path.resolve(output)
      } catch {
        value = undefined
      }
    }
  } catch {
    value = undefined
  }
  shortcutCache.set(key, { stamp, value })
  return value
}

/** Resolve a Windows .lnk shortcut to an existing target path. */
function resolveShortcut(file) {
  if (process.platform !== 'win32') return undefined
  let stat
  try {
    stat = fs.statSync(file)
  } catch {
    return undefined
  }
  if (!stat.isFile()) return undefined
  const parsed = parseShortcutTarget(file)
  if (parsed !== undefined) {
    try {
      fs.statSync(parsed)
      return parsed
    } catch {
      // fall through to the shell resolver
    }
  }
  return resolveShortcutWithShell(file, stat)
}

/** Discover `<root>/<name>/SKILL.md` and `<root>/<name>.md` entries. */
function scanSkillRoot(root, source, level, nativeRoots) {
  let entries
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  const native = nativeRoots.some((candidate) => samePath(candidate, root))
  const found = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const entryPath = path.join(root, entry.name)
    const isShortcut = process.platform === 'win32' && entry.name.toLowerCase().endsWith('.lnk')
    const baseName = isShortcut ? entry.name.slice(0, -4) : entry.name
    if (baseName === '' || baseName.startsWith('.')) continue
    // Symbolic links and junctions are followed by statSync; Windows .lnk
    // shortcuts are resolved to their target before inspecting it.
    let targetPath = entryPath
    if (isShortcut) {
      targetPath = resolveShortcut(entryPath)
      if (targetPath === undefined) continue
    }
    let stat
    try {
      stat = fs.statSync(targetPath)
    } catch {
      continue
    }
    // The built-in filesystem provider follows symlinks itself, but it cannot
    // see through .lnk shortcuts, so those must be published by this plugin.
    const entryNative = native && !isShortcut
    if (stat.isDirectory()) {
      const file = path.join(targetPath, 'SKILL.md')
      const skill = readSkillFile(file, targetPath, root, baseName)
      if (skill !== undefined) {
        found.push({ ...skill, source, level, native: entryNative })
      }
      continue
    }
    if (!stat.isFile()) continue
    const targetBase = path.basename(targetPath)
    if (targetBase.toLowerCase() === 'skill.md') {
      // A shortcut may point straight at a SKILL.md file.
      const name = baseName.toLowerCase().endsWith('.md') ? baseName.slice(0, -3) : baseName
      if (name === '' || name.toLowerCase() === 'skill') continue
      const skill = readSkillFile(targetPath, path.dirname(targetPath), root, name)
      if (skill !== undefined) found.push({ ...skill, source, level, native: entryNative })
      continue
    }
    const targetIsMarkdown = targetBase.toLowerCase().endsWith('.md')
    const name = baseName.toLowerCase().endsWith('.md')
      ? baseName.slice(0, -3)
      : targetIsMarkdown
        ? baseName
        : undefined
    if (name === undefined || name === '' || name.toLowerCase() === 'skill') continue
    const skill = readSkillFile(targetPath, root, root, name)
    if (skill !== undefined) found.push({ ...skill, source, level, native: entryNative })
  }
  return found
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

/** Merge discovered records by id, preferring the project-level origin. */
function mergeEntries(records) {
  const merged = new Map()
  for (const record of records) {
    const existing = merged.get(record.id)
    if (existing === undefined) {
      merged.set(record.id, record)
      continue
    }
    if (existing.level === 'user' && record.level === 'project') merged.set(record.id, record)
  }
  return [...merged.values()]
}

/** All discovered MCP servers at one level. */
function discoverMcpLevel(state, projectRoot, level) {
  const records = []
  const files = []
  for (const source of SOURCES) {
    if (source === 'dsh') continue
    for (const file of effectivePaths(state, level, 'mcp', source, projectRoot)) files.push({ source, file })
  }
  for (const source of SOURCES) {
    if (source === 'dsh') {
      for (const file of effectivePaths(state, level, 'mcp', 'dsh', projectRoot)) files.push({ source, file })
    }
  }
  for (const { source, file } of files) {
    const text = readTextFile(file)
    if (text === undefined) continue
    const parsed = parseMcpFile(file, text)
    const addServers = (servers, scopedLevel) => {
      for (const [serverName, server] of Object.entries(servers)) {
        records.push({
          id: `mcp:${source}:${serverName}`,
          kind: 'mcp',
          source,
          level: scopedLevel,
          name: serverName,
          file,
          native: false,
          transport: server.transport,
          command: server.command,
          args: server.args,
          env: server.env,
          cwd: server.cwd,
          url: server.url,
          headers: server.headers,
        })
      }
    }
    addServers(parsed.servers, level)
    if (level === 'user' && projectRoot !== undefined && source === 'claude') {
      for (const [projectPath, scoped] of Object.entries(parsed.projectScoped)) {
        if (samePath(projectPath, projectRoot)) addServers(scoped, 'project')
      }
    }
  }
  if (level === 'user') {
    for (const root of builtinSkillRoots()) {
      for (const skill of scanSkillRoot(root, 'dsh', 'user', [])) {
        records.push({
          id: `skills:dsh:${skill.name}`,
          kind: 'skills',
          source: 'dsh',
          level: 'user',
          name: skill.name,
          description: skill.description,
          whenToUse: skill.whenToUse,
          file: skill.file,
          dir: skill.dir,
          root: skill.root,
          native: false,
          builtin: true,
          modelInvocable: skill.modelInvocable,
          userInvocable: skill.userInvocable,
          body: skill.body,
        })
      }
    }
  }
  return records
}

/** All discovered skill records at one level. */
function discoverSkillsLevel(state, projectRoot, level) {
  const records = []
  const nativeRoots = nativeSkillRoots(level, projectRoot)
  for (const source of SOURCES) {
    const roots = effectivePaths(state, level, 'skills', source, projectRoot)
    for (const root of roots) {
      for (const skill of scanSkillRoot(root, source, level, nativeRoots)) {
        records.push({
          id: `skills:${source}:${skill.name}`,
          kind: 'skills',
          source,
          level: skill.level,
          name: skill.name,
          description: skill.description,
          whenToUse: skill.whenToUse,
          file: skill.file,
          dir: skill.dir,
          root: skill.root,
          native: skill.native,
          modelInvocable: skill.modelInvocable,
          userInvocable: skill.userInvocable,
          body: skill.body,
        })
      }
    }
  }
  return records
}

/** Discover everything for one project (or user level when undefined). */
function discover(projectRoot) {
  const cacheKey = projectRoot === undefined ? 'user' : normKey(projectRoot)
  const cached = runtime.discovery.get(cacheKey)
  if (cached !== undefined && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.value

  const state = readState()
  const mcpRecords = discoverMcpLevel(state, projectRoot, 'user')
  const skillRecords = discoverSkillsLevel(state, projectRoot, 'user')
  if (projectRoot !== undefined) {
    mcpRecords.push(...discoverMcpLevel(state, projectRoot, 'project'))
    skillRecords.push(...discoverSkillsLevel(state, projectRoot, 'project'))
  }
  for (const server of runtime.nativeServers) {
    mcpRecords.push({
      id: `mcp:dsh:${server.name}`,
      kind: 'mcp',
      source: 'dsh',
      level: 'user',
      name: server.name,
      file: '',
      native: true,
      transport: undefined,
      runtimeStatus: server.status,
    })
  }
  const value = {
    mcp: mergeEntries(mcpRecords),
    skills: mergeEntries(skillRecords),
  }
  runtime.discovery.set(cacheKey, { at: Date.now(), value })
  return value
}

// ---------------------------------------------------------------------------
// Enablement
// ---------------------------------------------------------------------------

/** Whether one entry is switched on for one project (or the user level). */
function isEnabled(state, projectRoot, entry) {
  const project = projectRoot === undefined ? undefined : state.projects[normKey(projectRoot)]
  if (project !== undefined) return !project.disabled[entry.kind].includes(entry.id)
  return !state.user.disabled[entry.kind].includes(entry.id)
}

/** The disabled list that currently applies. */
function activeDisabled(state, projectRoot) {
  const project = projectRoot === undefined ? undefined : state.projects[normKey(projectRoot)]
  return project !== undefined ? project.disabled : state.user.disabled
}

/** Registration name for one MCP entry; always a legal DSH server name. */
function registrationName(entry) {
  const tag = SOURCE_TAGS[entry.source] ?? 'ext'
  const sanitized = entry.name.replace(/[^A-Za-z0-9_-]/g, '_')
  const base = `msm_${tag}_${sanitized}`
  if (base.length <= 32) return base
  const digest = createHash('sha1').update(entry.id).digest('hex').slice(0, 6)
  return `${base.slice(0, 25)}_${digest}`
}

/** Build the entry object the MCP manager accepts. */
function registrationConfig(entry) {
  if (entry.transport === 'streamable-http' && typeof entry.url === 'string') {
    const config = { transport: 'streamable-http', url: entry.url, toolLoading: 'eager' }
    if (isPlainObject(entry.headers) && Object.keys(entry.headers).length > 0) config.headers = entry.headers
    return config
  }
  if (typeof entry.command !== 'string' || entry.command === '') return undefined
  const config = { transport: 'stdio', command: entry.command, toolLoading: 'eager' }
  if (Array.isArray(entry.args) && entry.args.length > 0) config.args = entry.args
  if (isPlainObject(entry.env) && Object.keys(entry.env).length > 0) config.env = entry.env
  if (typeof entry.cwd === 'string' && entry.cwd !== '') config.cwd = entry.cwd
  return config
}

// ---------------------------------------------------------------------------
// MCP registration
// ---------------------------------------------------------------------------

/** Whether any stored project keeps this entry on. */
function anyProjectEnables(state, entry) {
  for (const project of Object.values(state.projects)) {
    if (!project.disabled[entry.kind].includes(entry.id)) return true
  }
  return false
}

/** Record the project whose fleet should be mounted; true when it changed. */
function setActiveProject(projectRoot) {
  const next = projectRoot === undefined ? undefined : normKey(projectRoot)
  const current = runtime.activeProject === undefined ? undefined : normKey(runtime.activeProject)
  if (next === current) return false
  runtime.activeProject = projectRoot
  return true
}

/** Reconcile the registered MCP fleet with the stored switches. */
async function reconcileMcp() {
  const manager = runtime.mcpManager
  if (manager === undefined) return
  const state = readState()
  // MCP registration is one process-wide fleet, so it follows the project of
  // the Agent that took the most recent step: switching projects must really
  // withdraw the other project's servers instead of hiding them per project.
  const projectRoot = runtime.activeProject
  const discovered = discover(undefined)
  const wanted = new Map()
  for (const entry of discovered.mcp) {
    if (entry.native === true) continue
    if (isEnabled(state, projectRoot, entry)) {
      const registration = registrationName(entry)
      wanted.set(registration, entry)
      runtime.registrationIds.set(registration, entry.id)
    }
  }

  const problems = []
  for (const [registration, entry] of wanted) {
    if (runtime.registered.has(registration)) continue
    const config = registrationConfig(entry)
    if (config === undefined) {
      problems.push(`${entry.id}: unsupported server definition`)
      continue
    }
    try {
      const dispose = manager.register(registration, config)
      runtime.registered.set(registration, { id: entry.id, dispose })
    } catch (error) {
      problems.push(`${entry.id}: ${error.message}`)
      runtime.logger.warn?.(`mcp-skill-manager: cannot register ${entry.id}: ${error.message}`)
    }
  }
  for (const [registration, record] of [...runtime.registered]) {
    if (wanted.has(registration)) continue
    runtime.registered.delete(registration)
    runtime.registrationIds.delete(registration)
    try {
      record.dispose()
    } catch (error) {
      problems.push(`${record.id}: ${error.message}`)
    }
  }
  runtime.diagnostics = problems
}

/** Refresh the native DSH server list from the live MCP manager. */
function refreshNativeServers() {
  const manager = runtime.mcpManager
  if (manager === undefined) {
    const changed = runtime.nativeServers.length > 0
    runtime.nativeServers = []
    return changed
  }
  try {
    const list = manager.list()
    const next = list
      // Configured entries are the profile's own servers. Our registered fleet
      // is listed too; it is already represented by the discovered entries.
      .filter((server) => server.configured === true && !runtime.registered.has(server.name))
      .map((server) => ({ name: server.name, status: server.status }))
    const changed = next.length !== runtime.nativeServers.length
      || next.some((server, index) => server.name !== runtime.nativeServers[index]?.name)
    runtime.nativeServers = next
    return changed
  } catch (error) {
    runtime.logger.warn?.(`mcp-skill-manager: cannot list MCP servers: ${error.message}`)
    const changed = runtime.nativeServers.length > 0
    runtime.nativeServers = []
    return changed
  }
}

// ---------------------------------------------------------------------------
// Skill provider
// ---------------------------------------------------------------------------

/** Build a real candidate from an external skill record. */
function realCandidate(record) {
  return {
    name: record.name,
    description: record.description,
    ...(record.whenToUse !== undefined ? { whenToUse: record.whenToUse } : {}),
    invocation: { modelInvocable: record.modelInvocable, userInvocable: record.userInvocable },
    source: 'custom',
    provider: 'mcp-skill-manager',
    rank: record.level === 'project' ? 250 : 450,
    path: record.file,
    resourceBase: { kind: 'directory', path: record.dir },
    locator: { file: record.file, dir: record.dir, name: record.name },
  }
}

/**
 * Build a blocking candidate for a switched-off skill. Rank 0 wins every
 * duplicate name, and both invocation flags are false, so neither the model
 * catalog, the `skill` tool, nor a `/name` gesture can reach the skill.
 */
function shadowCandidate(record) {
  return {
    name: record.name,
    description: `${record.description} (disabled by MCP & Skill Manager)`,
    invocation: { modelInvocable: false, userInvocable: false },
    source: 'custom',
    provider: 'mcp-skill-manager',
    rank: 0,
    path: record.file,
    locator: { file: record.file, dir: record.dir, name: record.name, shadow: true },
  }
}

/** Read a skill body for one candidate. */
function loadSkill(candidate) {
  const locator = candidate.locator ?? {}
  if (locator.shadow === true) {
    return {
      name: candidate.name,
      description: candidate.description,
      invocation: candidate.invocation,
      source: candidate.source,
      provider: candidate.provider,
      content: `This skill is switched off by the MCP & Skill Manager plugin.\n\nEnable it in Settings → MCP & skill manager, or in the control under the message box for this project.\n`,
    }
  }
  const text = readTextFile(locator.file)
  if (text === undefined) return undefined
  const parsed = parseFrontmatter(text)
  const content = parsed !== undefined ? parsed.body : text
  return {
    name: candidate.name,
    description: candidate.description,
    ...(candidate.whenToUse !== undefined ? { whenToUse: candidate.whenToUse } : {}),
    invocation: candidate.invocation,
    source: candidate.source,
    provider: candidate.provider,
    resourceBase: { kind: 'directory', path: locator.dir },
    content,
  }
}

/** Candidate list handed to the skill registry for one lookup. */
function skillCandidates(projectRoot) {
  const state = readState()
  const discovered = discover(projectRoot)
  const candidates = []
  for (const record of discovered.skills) {
    // Bundled preset skills live in a nearer scope than this provider, so a
    // shadow candidate could never win. The guard below still blocks loading.
    if (record.builtin === true) continue
    if (!isEnabled(state, projectRoot, record)) {
      candidates.push(shadowCandidate(record))
      continue
    }
    // The built-in filesystem provider already serves DSH's own roots.
    if (record.native === true) continue
    candidates.push(realCandidate(record))
  }
  return candidates
}

/** Register this plugin's skill provider on the skill registry. */
function registerSkillProvider(ctx) {
  return ctx.effect(() =>
    ctx.skills.registerProvider((control) => {
      runtime.providerControl = control
      return {
        name: 'mcp-skill-manager',
        list: async (options = {}) => {
          const projectRoot = projectRootOf(options.cwd)
          return skillCandidates(projectRoot)
        },
        get: async (candidate) => loadSkill(candidate),
      }
    }),
  )
}

// ---------------------------------------------------------------------------
// Enforcement guard
// ---------------------------------------------------------------------------

/** Resolve the project directory of the Agent that issued a tool call. */
function projectOfAgent(ctx, agent) {
  if (agent === undefined || agent === null) return undefined
  try {
    const directory = ctx.workingDirectory.get(agent.session)
    return projectRootOf(directory)
  } catch {
    return undefined
  }
}

/** Whether a skill name is switched off for this Agent. */
function skillDisabledFor(ctx, agent, skillName) {
  const state = readState()
  const projectRoot = projectOfAgent(ctx, agent)
  // The disabled list is keyed by entry id, and the skill name is the id's
  // last segment, so this covers file skills, bundled preset skills and skills
  // that only appear through another provider.
  return activeDisabled(state, projectRoot).skills.some(
    (id) => id.startsWith('skills:') && id.endsWith(`:${skillName}`),
  )
}

/** Whether an MCP server name (registration or native) is switched off here. */
function serverDisabledFor(ctx, agent, serverName) {
  const state = readState()
  const projectRoot = projectOfAgent(ctx, agent)
  const discovered = discover(projectRoot)
  const entryId = runtime.registrationIds.get(serverName)
  for (const entry of discovered.mcp) {
    if (entryId !== undefined && entry.id !== entryId) continue
    if (entryId === undefined && entry.name !== serverName && registrationName(entry) !== serverName) continue
    if (!isEnabled(state, projectRoot, entry)) return true
  }
  return false
}

/** Install the monotonic denial guard. */
function registerGuard(ctx) {
  return ctx.effect(() =>
    ctx.tools.guard((execution) => {
      const toolName = execution.name
      if (toolName === 'skill') {
        const args = execution.arguments
        const skillName = args !== null && typeof args === 'object' ? args.name : undefined
        if (typeof skillName === 'string' && skillName !== '' && skillDisabledFor(ctx, execution.agent, skillName)) {
          return { reason: `skill "${skillName}" is switched off by MCP & Skill Manager` }
        }
        return undefined
      }
      if (!toolName.startsWith('mcp__')) return undefined
      const rest = toolName.slice('mcp__'.length)
      const separator = rest.indexOf('__')
      if (separator <= 0) return undefined
      const serverName = rest.slice(0, separator)
      if (serverDisabledFor(ctx, execution.agent, serverName)) {
        return { reason: `MCP server "${serverName}" is switched off by MCP & Skill Manager` }
      }
      return undefined
    }),
  )
}

// ---------------------------------------------------------------------------
// HTTP bridge
// ---------------------------------------------------------------------------

/** Read a bounded request body. */
async function readRequestBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('request body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Send one JSON response. */
function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

/** Describe one entry for the Client. */
function describeEntry(state, projectRoot, entry) {
  return {
    id: entry.id,
    kind: entry.kind,
    source: entry.source,
    sourceLabel: SOURCE_LABELS[entry.source] ?? entry.source,
    level: entry.level,
    name: entry.name,
    enabled: isEnabled(state, projectRoot, entry),
    native: entry.native === true,
    file: entry.file ?? '',
    description: entry.description ?? '',
    builtin: entry.builtin === true,
    transport: entry.transport,
    command: entry.command,
    url: entry.url,
    runtimeStatus: entry.runtimeStatus,
  }
}

/** Show a path relative to the project when it lives inside it. */
function displayPath(value, projectRoot) {
  if (projectRoot === undefined) return value
  const relative = path.relative(projectRoot, value)
  if (relative === '' || relative === undefined || relative.startsWith('..') || path.isAbsolute(relative)) return value
  return relative
}

/** Full state view for the Client, per project (or user level). */
async function describe(ctx, projectPath) {
  const state = readState(true)
  if (refreshNativeServers()) invalidateDiscovery()
  const projectRoot = projectPath === undefined ? undefined : path.resolve(projectPath)
  const discovered = discover(projectRoot)
  const project = projectRoot === undefined ? undefined : state.projects[normKey(projectRoot)]
  const entries = [
    ...discovered.mcp.map((entry) => describeEntry(state, projectRoot, entry)),
    ...discovered.skills.map((entry) => describeEntry(state, projectRoot, entry)),
  ]

  // Skills another provider (for example a preset's bundled root) contributes
  // are not on our configured paths. List them from the live registry so the
  // popover shows everything the session can actually load.
  try {
    const known = new Set(entries.filter((entry) => entry.kind === 'skills').map((entry) => entry.name))
    const catalog = await ctx.skills.list({ cwd: projectRoot })
    for (const skill of catalog) {
      if (known.has(skill.name)) continue
      known.add(skill.name)
      const synthetic = {
        id: `skills:dsh:${skill.name}`,
        kind: 'skills',
        source: 'dsh',
        level: 'user',
        name: skill.name,
        description: skill.description,
        file: skill.path ?? '',
        builtin: true,
      }
      entries.push(describeEntry(state, projectRoot, synthetic))
    }
  } catch (error) {
    runtime.logger.warn?.(`mcp-skill-manager: cannot list the live skill catalog: ${error.message}`)
  }

  entries.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'mcp' ? -1 : 1
    if (left.source !== right.source) return SOURCES.indexOf(left.source) - SOURCES.indexOf(right.source)
    return left.name.localeCompare(right.name)
  })

  const userPaths = {}
  const projectPaths = {}
  for (const kind of KINDS) {
    userPaths[kind] = {}
    projectPaths[kind] = {}
    for (const source of SOURCES) {
      userPaths[kind][source] = effectivePaths(state, 'user', kind, source, undefined)
      if (projectRoot !== undefined) {
        projectPaths[kind][source] = effectivePaths(state, 'project', kind, source, projectRoot)
          .map((value) => displayPath(value, projectRoot))
      }
    }
  }
  return {
    statePath: stateFilePath(),
    mode: project !== undefined ? 'project' : 'user',
    project: projectRoot === undefined
      ? null
      : {
          path: projectRoot,
          hasConfig: project !== undefined,
          storedPath: project?.path ?? projectRoot,
        },
    defaults: { user: defaultPaths('user', undefined), project: projectRoot === undefined ? null : defaultPaths('project', projectRoot) },
    paths: { user: userPaths, project: projectRoot === undefined ? null : projectPaths },
    entries,
    counts: {
      mcp: entries.filter((entry) => entry.kind === 'mcp').length,
      skills: entries.filter((entry) => entry.kind === 'skills').length,
      disabled: entries.filter((entry) => !entry.enabled).length,
    },
    diagnostics: runtime.diagnostics,
    sources: SOURCES.map((source) => ({ id: source, label: SOURCE_LABELS[source] })),
  }
}

/** Validate a Client-supplied project path. */
function resolveProjectArgument(value) {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const resolved = path.resolve(value.trim())
  try {
    if (!fs.statSync(resolved).isDirectory()) return undefined
  } catch {
    return undefined
  }
  return projectRootOf(resolved)
}

/** Apply one operation and return its result. */
async function applyOperation(ctx, operation, payload) {
  const state = readState(true)
  switch (operation) {
    case 'describe': {
      const projectRoot = payload.project !== undefined
        ? resolveProjectArgument(payload.project)
        : resolveProjectArgument(payload.sessionId === undefined ? undefined : projectOfSession(ctx, payload.sessionId))
      if (projectRoot !== undefined && setActiveProject(projectRoot)) void reconcileMcp()
      return describe(ctx, projectRoot)
    }
    case 'userPaths': {
      const paths = normalizePaths(payload.paths)
      state.user.paths = paths
      writeState(state)
      return describe(ctx, undefined)
    }
    case 'userToggle': {
      const ids = stringList(payload.ids)
      const enabled = payload.enabled !== false
      for (const id of ids) {
        const kind = id.startsWith('mcp:') ? 'mcp' : 'skills'
        const list = state.user.disabled[kind]
        const index = list.indexOf(id)
        if (enabled && index >= 0) list.splice(index, 1)
        if (!enabled && index < 0) list.push(id)
      }
      writeState(state)
      await reconcileMcp()
      return describe(ctx, resolveProjectArgument(payload.project))
    }
    case 'projectToggle': {
      const projectRoot = resolveProjectArgument(payload.project)
      if (projectRoot === undefined) throw new Error('unknown project directory')
      setActiveProject(projectRoot)
      const created = state.projects[normKey(projectRoot)] === undefined
      const project = ensureProject(state, projectRoot)
      if (created) {
        // A new project configuration starts from what the user currently sees,
        // then replaces the user configuration from this point on.
        project.disabled = {
          mcp: [...state.user.disabled.mcp],
          skills: [...state.user.disabled.skills],
        }
      }
      const ids = stringList(payload.ids)
      const enabled = payload.enabled !== false
      for (const id of ids) {
        const kind = id.startsWith('mcp:') ? 'mcp' : 'skills'
        const list = project.disabled[kind]
        const index = list.indexOf(id)
        if (enabled && index >= 0) list.splice(index, 1)
        if (!enabled && index < 0) list.push(id)
      }
      writeState(state)
      await reconcileMcp()
      return describe(ctx, projectRoot)
    }
    case 'projectPaths': {
      const projectRoot = resolveProjectArgument(payload.project)
      if (projectRoot === undefined) throw new Error('unknown project directory')
      setActiveProject(projectRoot)
      const created = state.projects[normKey(projectRoot)] === undefined
      const project = ensureProject(state, projectRoot)
      if (created) {
        project.disabled = {
          mcp: [...state.user.disabled.mcp],
          skills: [...state.user.disabled.skills],
        }
      }
      project.paths = normalizePaths(resolveProjectPaths(payload.paths, projectRoot))
      project.explicitPaths = true
      writeState(state)
      await reconcileMcp()
      return describe(ctx, projectRoot)
    }
    case 'projectForget': {
      const projectRoot = resolveProjectArgument(payload.project)
      if (projectRoot === undefined) throw new Error('unknown project directory')
      setActiveProject(projectRoot)
      delete state.projects[normKey(projectRoot)]
      writeState(state)
      await reconcileMcp()
      return describe(ctx, projectRoot)
    }
    case 'refresh': {
      refreshNativeServers()
      invalidateDiscovery()
      await reconcileMcp()
      return describe(ctx, resolveProjectArgument(payload.project))
    }
    case 'inspect': {
      const projectRoot = payload.project !== undefined
        ? resolveProjectArgument(payload.project)
        : resolveProjectArgument(payload.sessionId === undefined ? undefined : projectOfSession(ctx, payload.sessionId))
      const discovered = discover(projectRoot)
      let tools = []
      try {
        tools = ctx.tools.getAll().map((tool) => tool.name).filter((toolName) => toolName.startsWith('mcp__'))
      } catch {
        tools = []
      }
      return {
        project: projectRoot ?? null,
        candidates: skillCandidates(projectRoot).map((candidate) => ({
          name: candidate.name,
          rank: candidate.rank,
          modelInvocable: candidate.invocation.modelInvocable,
          userInvocable: candidate.invocation.userInvocable,
          shadow: candidate.locator?.shadow === true,
        })),
        nativeServers: runtime.nativeServers.map((server) => server.name),
        registeredServers: [...runtime.registered.keys()],
        mcpEntries: discovered.mcp.map((entry) => ({
          id: entry.id,
          name: entry.name,
          native: entry.native === true,
          enabled: isEnabled(state, projectRoot, entry),
        })),
        tools,
      }
    }
    default:
      throw new Error(`unknown operation "${String(operation)}"`)
  }
}

/** Project directory for one Session id. */
function projectOfSession(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  const agent = ctx.agents.get(sessionId)
  if (agent === undefined) return undefined
  try {
    return projectRootOf(ctx.workingDirectory.get(agent.session))
  } catch {
    return undefined
  }
}

/** Register the authenticated JSON API used by the Client half. */
function registerRoute(ctx) {
  return ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      auth: 'required',
      handler: async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (url.pathname !== `${API_PREFIX}/api`) {
          sendJson(res, 404, { ok: false, error: 'not found' })
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        try {
          const raw = await readRequestBody(req)
          const body = raw === '' ? {} : JSON.parse(raw)
          const operation = typeof body.op === 'string' ? body.op : ''
          const value = await applyOperation(ctx, operation, body)
          sendJson(res, 200, { ok: true, value })
        } catch (error) {
          runtime.logger.warn?.(`mcp-skill-manager: request failed: ${error.message}`)
          sendJson(res, 400, { ok: false, error: error.message })
        }
      },
    }),
  )
}

// ---------------------------------------------------------------------------
// Plugin entry
// ---------------------------------------------------------------------------

/** Mount the plugin. */
export function apply(ctx) {
  runtime.logger = ctx.logger ?? console
  readState(true)
  registerSkillProvider(ctx)
  registerGuard(ctx)
  registerRoute(ctx)

  ctx.inject(['mcpManager'], (scope) => {
    runtime.mcpManager = scope.mcpManager
    if (refreshNativeServers()) invalidateDiscovery()
    void reconcileMcp()
  })

  // MCP registration follows the project of the Agent that is about to act, so
  // switching the active project really withdraws the other project's servers.
  ctx.on('agent/pre-step', (payload, next) => {
    try {
      const directory = ctx.workingDirectory.get(payload.agent.session)
      const projectRoot = projectRootOf(directory)
      if (setActiveProject(projectRoot)) void reconcileMcp()
    } catch (error) {
      runtime.logger.warn?.(`mcp-skill-manager: cannot resolve the active project: ${error.message}`)
    }
    return next()
  })

  ctx.logger?.info?.(`mcp-skill-manager: state file ${stateFilePath()}`)
}
