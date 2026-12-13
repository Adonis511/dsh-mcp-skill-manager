/**
 * MCP & skill manager — Client half.
 *
 * Two surfaces share one Host API: a Settings page that edits the user-level
 * paths and switches, and a compact control below the message box that shows
 * every skill and MCP server reachable from the current project and writes the
 * per-project configuration.
 */
window.__ModuleLoader__.load({
  id: 'dsh-mcp-skill-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    let createPortal
    try {
      createPortal = require('react-dom').createPortal
    } catch {
      createPortal = undefined
    }

    const NS = 'dsh-mcp-skill-manager'
    const API = '/mcp-skill-manager/api'
    const SOURCES = ['cursor', 'vscode', 'codex', 'claude', 'dsh', 'custom']
    const SOURCE_LABELS = {
      cursor: 'Cursor',
      vscode: 'VS Code',
      codex: 'Codex',
      claude: 'Claude Code',
      dsh: 'DSH',
      custom: 'Custom',
    }

    // The composer popover keeps its own dark surface: wallpaper/glass themes
    // override the alias background tokens with translucent colors that can end
    // up lighter than the label tokens, so the panel must not depend on them.
    const PANEL = {
      bg: 'rgba(26, 27, 32, 0.97)',
      text: '#f2f3f7',
      muted: '#a9adba',
      border: 'rgba(255, 255, 255, 0.14)',
      divider: 'rgba(255, 255, 255, 0.08)',
      control: 'rgba(255, 255, 255, 0.07)',
      field: 'rgba(0, 0, 0, 0.28)',
    }

    const EN = {
      title: 'MCP & skills',
      intro:
        'Reads the MCP configuration files and skill directories that Cursor, VS Code, Codex, Claude Code and DSH already use. Switched-off entries cannot be loaded or called by the model.',
      stateFile: 'State file',
      paths: 'User-level paths',
      pathsHint:
        'One path per line. Leave a box empty to fall back to the built-in defaults. Missing files and directories are ignored.',
      mcpFiles: 'MCP configuration files',
      skillDirs: 'Skill directories',
      savePaths: 'Save paths',
      saved: 'Saved',
      toggles: 'User-level switches',
      togglesHint:
        'Applies whenever a project has no configuration of its own. A project configuration, created under the message box, replaces these switches for that project.',
      enableAll: 'Enable all',
      disableAll: 'Disable all',
      loading: 'Loading…',
      empty: 'Nothing found under the configured paths yet.',
      mcp: 'MCP servers',
      skills: 'Skills',
      on: 'On',
      off: 'Off',
      native: 'Managed by DSH',
      builtin: 'Built-in',
      retry: 'Retry',
      projectMode: 'Project configuration replaces the user configuration here',
      userMode: 'Using the user-level configuration',
      clearProject: 'Remove project configuration',
      project: 'Project',
      noProject: 'This session has no project directory yet.',
      control: 'MCP & skills',
      projectPaths: 'Project paths',
      projectPathsHint: 'Stored per project; these paths replace the user-level paths for this project.',
      hidePaths: 'Hide paths',
      custom: 'Custom',
      configFile: 'Configuration file',
      projectConfigPath: 'Project entry',
      pathsSummary: 'Effective paths',
      none: 'none',
      close: 'Close',
      refresh: 'Refresh',
      disabledCount: 'off',
    }

    const ZH = {
      title: 'MCP 与 Skill',
      intro:
        '读取 Cursor、VS Code、Codex、Claude Code 与 DSH 已使用的 MCP 配置文件与 skill 目录。被关闭的条目模型无法加载或调用。',
      stateFile: '状态文件',
      paths: '用户级路径',
      pathsHint: '每行一个路径。留空则使用内置默认值；不存在的文件或目录会被忽略。',
      mcpFiles: 'MCP 配置文件',
      skillDirs: 'Skill 目录',
      savePaths: '保存路径',
      saved: '已保存',
      toggles: '用户级开关',
      togglesHint:
        '当项目没有自己的配置时生效。在发送框下方创建的「项目级配置」会取代这些开关。',
      enableAll: '全部开启',
      disableAll: '全部关闭',
      loading: '加载中…',
      empty: '配置路径下暂未发现任何条目。',
      mcp: 'MCP 服务',
      skills: 'Skill',
      on: '开启',
      off: '关闭',
      native: '由 DSH 管理',
      builtin: 'DSH 内置',
      retry: '重试',
      projectMode: '项目级配置已取代用户级配置',
      userMode: '当前使用用户级配置',
      clearProject: '删除项目级配置',
      project: '项目',
      noProject: '当前会话还没有项目目录。',
      control: 'MCP 与 Skill',
      projectPaths: '项目级路径',
      projectPathsHint: '按项目保存；这些路径在本项目中取代用户级路径。',
      hidePaths: '收起路径',
      custom: '自定义',
      configFile: '配置文件',
      projectConfigPath: '项目配置位置',
      pathsSummary: '生效路径',
      none: '无',
      close: '收起',
      refresh: '刷新',
      disabledCount: '关闭',
    }

    /** Call the Host API; resolves the returned describe payload. */
    async function call(op, payload) {
      const response = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ op, ...(payload ?? {}) }),
      })
      const text = await response.text()
      let body
      try {
        body = JSON.parse(text)
      } catch {
        throw new Error(`${response.status}: ${text.slice(0, 200)}`)
      }
      if (body === null || typeof body !== 'object' || body.ok !== true) {
        throw new Error((body && body.error) || `request failed (${response.status})`)
      }
      return body.value
    }

    /** Small labelled switch that keeps the host's role/aria behaviour. */
    function PanelPortal(props) {
      if (createPortal === undefined || typeof document === 'undefined') return props.children
      return createPortal(props.children, document.body)
    }

    /** Small labelled switch that keeps the host's role/aria behaviour. */
    function Switch(props) {
      const { checked, onChange, disabled, label, tone } = props
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        disabled: disabled === true,
        onClick: (event) => {
          event.preventDefault()
          onChange(!checked)
        },
        style: {
          position: 'relative',
          width: 34,
          height: 20,
          flex: '0 0 auto',
          borderRadius: 999,
          border: tone === true ? `1px solid ${PANEL.border}` : '1px solid var(--dsw-alias-border-l2)',
          background: checked
            ? (tone === true ? '#3b9fe0' : 'var(--dsw-alias-brand-primary)')
            : (tone === true ? 'rgba(255, 255, 255, 0.16)' : 'var(--dsw-alias-bg-layer-2)'),
          cursor: disabled === true ? 'default' : 'pointer',
          opacity: disabled === true ? 0.5 : 1,
          padding: 0,
          transition: 'background 120ms ease',
        },
      }, h('span', {
        'aria-hidden': true,
        style: {
          position: 'absolute',
          top: 2,
          left: checked ? 16 : 2,
          width: 14,
          height: 14,
          borderRadius: 999,
          background: '#fff',
          transition: 'left 120ms ease',
        },
      }))
    }

    /** One "name — source — file" row with a switch. */
    function EntryRow(props) {
      const { entry, t, busy, onToggle, tone } = props
      const textColor = tone === true ? PANEL.text : 'var(--dsw-alias-label-primary)'
      const mutedColor = tone === true ? PANEL.muted : 'var(--dsw-alias-label-secondary)'
      const divider = tone === true ? PANEL.divider : 'var(--dsw-alias-border-l1)'
      const badgeBorder = tone === true ? PANEL.border : 'var(--dsw-alias-border-l1)'
      const meta = [entry.source === 'custom' ? t('custom') : (SOURCE_LABELS[entry.source] ?? entry.sourceLabel)]
      if (entry.native === true) meta.push(t('native'))
      if (entry.builtin === true) meta.push(t('builtin'))
      if (entry.level === 'project') meta.push('project')
      return h('div', {
        style: {
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          padding: '8px 0',
          borderTop: `1px solid ${divider}`,
        },
      },
        h('div', { style: { minWidth: 0, flex: '1 1 auto' } },
          h('div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              color: textColor,
              fontSize: 13,
              fontWeight: 600,
            },
          },
            h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, entry.name),
            h('span', {
              style: {
                fontSize: 11,
                fontWeight: 500,
                color: mutedColor,
                border: `1px solid ${badgeBorder}`,
                borderRadius: 999,
                padding: '0 7px',
                lineHeight: '17px',
                flex: '0 0 auto',
              },
            }, meta.join(' · ')),
          ),
          entry.description !== '' && h('div', {
            style: {
              fontSize: 12,
              color: mutedColor,
              marginTop: 2,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            },
            title: entry.description,
          }, entry.description),
          entry.file !== '' && h('div', {
            style: {
              fontSize: 11,
              color: mutedColor,
              marginTop: 2,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            },
            title: entry.file,
          }, entry.file),
        ),
        h(Switch, {
          checked: entry.enabled,
          disabled: busy,
          tone: tone === true,
          label: `${entry.name} ${entry.enabled ? t('on') : t('off')}`,
          onChange: (next) => onToggle(entry, next),
        }),
      )
    }

    /** Grouped switch list shared by both surfaces. */
    function EntryList(props) {
      const { entries, t, busy, onToggle, emptyText, tone } = props
      const mutedColor = tone === true ? PANEL.muted : 'var(--dsw-alias-label-secondary)'
      if (entries.length === 0) {
        return h('p', { style: { color: mutedColor, fontSize: 12, margin: '8px 0' } }, emptyText)
      }
      const mcp = entries.filter((entry) => entry.kind === 'mcp')
      const skills = entries.filter((entry) => entry.kind === 'skills')
      return h('div', null,
        mcp.length > 0 && h('div', { style: { marginTop: 8 } },
          h('div', { style: { fontSize: 11, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: mutedColor } }, t('mcp')),
          ...mcp.map((entry) => h(EntryRow, { key: entry.id, entry, t, busy, onToggle, tone })),
        ),
        skills.length > 0 && h('div', { style: { marginTop: 12 } },
          h('div', { style: { fontSize: 11, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: mutedColor } }, t('skills')),
          ...skills.map((entry) => h(EntryRow, { key: entry.id, entry, t, busy, onToggle, tone })),
        ),
      )
    }

    /** Small text button. */
    function TextButton(props) {
      const { onClick, children, disabled, tone } = props
      return h('button', {
        type: 'button',
        onClick,
        disabled: disabled === true,
        style: {
          border: tone === true ? `1px solid ${PANEL.border}` : '1px solid var(--dsw-alias-border-l2)',
          background: tone === true ? PANEL.control : 'var(--dsw-alias-bg-layer-2)',
          color: tone === true ? PANEL.text : 'var(--dsw-alias-label-primary)',
          borderRadius: 8,
          padding: '4px 10px',
          fontSize: 12,
          cursor: disabled === true ? 'default' : 'pointer',
          opacity: disabled === true ? 0.5 : 1,
        },
      }, children)
    }

    /** Path editor for one source and kind. */
    function PathEditor(props) {
      const { label, value, onChange, tone } = props
      return h('label', { style: { display: 'block', marginTop: 8 } },
        h('span', { style: { display: 'block', fontSize: 12, color: tone === true ? PANEL.muted : 'var(--dsw-alias-label-secondary)', marginBottom: 4 } }, label),
        h('textarea', {
          value: value,
          spellCheck: false,
          onChange: (event) => onChange(event.target.value),
          style: {
            width: '100%',
            minHeight: 46,
            resize: 'vertical',
            boxSizing: 'border-box',
            padding: '6px 8px',
            fontSize: 12,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            color: tone === true ? PANEL.text : 'var(--dsw-alias-label-primary)',
            background: tone === true ? PANEL.field : 'var(--dsw-alias-bg-layer-2)',
            border: tone === true ? `1px solid ${PANEL.border}` : '1px solid var(--dsw-alias-border-l2)',
            borderRadius: 8,
          },
        }),
      )
    }

    /** Convert one path list to textarea text. */
    function joinPaths(list) {
      return Array.isArray(list) ? list.join('\n') : ''
    }

    /** Convert textarea text to a path list. */
    function splitPaths(text) {
      return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '')
    }

    /** Settings page: user-level paths and switches. */
    function SettingsSection(props) {
      const { t } = props
      const dataState = React.useState(null)
      const data = dataState[0]
      const setData = dataState[1]
      const draftState = React.useState({})
      const drafts = draftState[0]
      const setDrafts = draftState[1]
      const busyState = React.useState(false)
      const busy = busyState[0]
      const setBusy = busyState[1]
      const errorState = React.useState('')
      const error = errorState[0]
      const setError = errorState[1]
      const savedState = React.useState(false)
      const saved = savedState[0]
      const setSaved = savedState[1]

      const adopt = React.useCallback((next) => {
        setData(next)
        const nextDrafts = {}
        for (const kind of ['mcp', 'skills']) {
          for (const source of SOURCES) {
            nextDrafts[`${kind}:${source}`] = joinPaths(next.paths.user[kind][source])
          }
        }
        setDrafts(nextDrafts)
      }, [])

      const load = React.useCallback(() => {
        setBusy(true)
        setError('')
        call('describe', {})
          .then((next) => adopt(next))
          .catch((failure) => setError(failure.message))
          .finally(() => setBusy(false))
      }, [adopt])

      React.useEffect(() => {
        load()
      }, [load])

      const setDraft = (kind, source, text) => {
        setSaved(false)
        setDrafts((current) => ({ ...current, [`${kind}:${source}`]: text }))
      }

      const savePaths = () => {
        setBusy(true)
        setError('')
        const paths = { mcp: {}, skills: {} }
        for (const kind of ['mcp', 'skills']) {
          for (const source of SOURCES) paths[kind][source] = splitPaths(drafts[`${kind}:${source}`] ?? '')
        }
        call('userPaths', { paths })
          .then((next) => {
            adopt(next)
            setSaved(true)
          })
          .catch((failure) => setError(failure.message))
          .finally(() => setBusy(false))
      }

      const mutate = (ids, enabled) => {
        setBusy(true)
        setError('')
        call('userToggle', { ids, enabled })
          .then((next) => adopt(next))
          .catch((failure) => setError(failure.message))
          .finally(() => setBusy(false))
      }

      if (data === null) {
        return h('div', { style: { padding: 16, color: 'var(--dsw-alias-label-secondary)' } }, error !== '' ? error : t('loading'))
      }

      const entries = data.entries
      return h('div', { style: { padding: '4px 16px 28px', maxWidth: 880 } },
        h('h2', { style: { margin: '0 0 4px', fontSize: 18, color: 'var(--dsw-alias-label-primary)' } }, t('title')),
        h('p', { style: { margin: '0 0 10px', fontSize: 12, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' } }, t('intro')),
        h('p', { style: { margin: '0 0 14px', fontSize: 11, color: 'var(--dsw-alias-label-secondary)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' } },
          `${t('stateFile')}: ${data.statePath}`),

        error !== '' && h('p', { style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12 } },
          error,
          ' ',
          h(TextButton, { onClick: load }, t('retry')),
        ),

        h('h3', { style: { margin: '8px 0 2px', fontSize: 14, color: 'var(--dsw-alias-label-primary)' } }, t('paths')),
        h('p', { style: { margin: 0, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, t('pathsHint')),
        ...SOURCES.map((source) => h('div', {
          key: source,
          style: {
            marginTop: 10,
            padding: '10px 12px 12px',
            border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: 10,
            background: 'var(--dsw-alias-bg-layer-1)',
          },
        },
          h('div', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, SOURCE_LABELS[source]),
          h(PathEditor, {
            label: t('mcpFiles'),
            value: drafts[`mcp:${source}`] ?? '',
            onChange: (text) => setDraft('mcp', source, text),
          }),
          h(PathEditor, {
            label: t('skillDirs'),
            value: drafts[`skills:${source}`] ?? '',
            onChange: (text) => setDraft('skills', source, text),
          }),
        )),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 } },
          h(TextButton, { onClick: savePaths, disabled: busy }, t('savePaths')),
          saved && h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-success-primary)' } }, t('saved')),
        ),

        h('h3', { style: { margin: '24px 0 2px', fontSize: 14, color: 'var(--dsw-alias-label-primary)' } }, t('toggles')),
        h('p', { style: { margin: 0, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, t('togglesHint')),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
          h(TextButton, {
            onClick: () => mutate(entries.map((entry) => entry.id), true),
            disabled: busy,
          }, t('enableAll')),
          h(TextButton, {
            onClick: () => mutate(entries.map((entry) => entry.id), false),
            disabled: busy,
          }, t('disableAll')),
          h(TextButton, { onClick: load, disabled: busy }, t('refresh')),
        ),
        h(EntryList, {
          entries,
          t,
          busy,
          emptyText: t('empty'),
          onToggle: (entry, next) => mutate([entry.id], next),
        }),
      )
    }

    /** Composer-toolbar control and its upward popover, mirroring the host controls. */
    function ComposerControl(props) {
      const { t, sessionId } = props
      const dataState = React.useState(null)
      const data = dataState[0]
      const setData = dataState[1]
      const openState = React.useState(false)
      const open = openState[0]
      const setOpen = openState[1]
      const busyState = React.useState(false)
      const busy = busyState[0]
      const setBusy = busyState[1]
      const errorState = React.useState('')
      const error = errorState[0]
      const setError = errorState[1]
      const showPathsState = React.useState(false)
      const showPaths = showPathsState[0]
      const setShowPaths = showPathsState[1]
      const pathDraftState = React.useState({})
      const pathDrafts = pathDraftState[0]
      const setPathDrafts = pathDraftState[1]
      const menuState = React.useState({ left: 12, width: 420, bottom: 12, maxHeight: 420 })
      const menu = menuState[0]
      const setMenu = menuState[1]
      const triggerRef = React.useRef(null)

      const adopt = React.useCallback((next) => {
        setData(next)
        const nextDrafts = {}
        const projectPaths = next.paths.project
        for (const kind of ['mcp', 'skills']) {
          for (const source of SOURCES) {
            nextDrafts[`${kind}:${source}`] = projectPaths === null ? '' : joinPaths(projectPaths[kind][source])
          }
        }
        setPathDrafts(nextDrafts)
      }, [])

      const load = React.useCallback(() => {
        setBusy(true)
        setError('')
        call('describe', { sessionId })
          .then((next) => adopt(next))
          .catch((failure) => setError(failure.message))
          .finally(() => setBusy(false))
      }, [adopt, sessionId])

      React.useEffect(() => {
        load()
      }, [load])

      const project = data !== null && data.project !== null ? data.project.path : undefined

      const toggle = (entry, next) => {
        if (project === undefined) return
        setBusy(true)
        setError('')
        call('projectToggle', { project, ids: [entry.id], enabled: next })
          .then((value) => adopt(value))
          .catch((failure) => setError(failure.message))
          .finally(() => setBusy(false))
      }

      const bulk = (enabled) => {
        if (project === undefined || data === null) return
        setBusy(true)
        setError('')
        call('projectToggle', { project, ids: data.entries.map((entry) => entry.id), enabled })
          .then((value) => adopt(value))
          .catch((failure) => setError(failure.message))
          .finally(() => setBusy(false))
      }

      const forget = () => {
        if (project === undefined) return
        setBusy(true)
        setError('')
        call('projectForget', { project })
          .then((value) => adopt(value))
          .catch((failure) => setError(failure.message))
          .finally(() => setBusy(false))
      }

      const saveProjectPaths = () => {
        if (project === undefined) return
        setBusy(true)
        setError('')
        const paths = { mcp: {}, skills: {} }
        for (const kind of ['mcp', 'skills']) {
          for (const source of SOURCES) paths[kind][source] = splitPaths(pathDrafts[`${kind}:${source}`] ?? '')
        }
        call('projectPaths', { project, paths })
          .then((value) => adopt(value))
          .catch((failure) => setError(failure.message))
          .finally(() => setBusy(false))
      }

      const openMenu = () => {
        const element = triggerRef.current
        const width = Math.min(460, Math.max(300, (window.innerWidth || 1024) - 24))
        if (element === null) {
          setMenu({ left: 12, width, bottom: 80, maxHeight: 420 })
          setOpen(true)
          return
        }
        const rect = element.getBoundingClientRect()
        const left = Math.max(12, Math.min(rect.left, (window.innerWidth || 1024) - width - 12))
        const bottom = Math.max(12, (window.innerHeight || 768) - rect.top + 8)
        const maxHeight = Math.max(200, Math.min(520, rect.top - 20))
        setMenu({ left, width, bottom, maxHeight })
        setOpen(true)
      }

      const toggleMenu = () => {
        if (open) setOpen(false)
        else openMenu()
      }

      React.useEffect(() => {
        if (!open) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        const onViewportChange = () => setOpen(false)
        const onPointerDown = (event) => {
          const target = event.target
          if (target === null || typeof target.closest !== 'function') return
          if (target.closest('[role="dialog"]') !== null) return
          if (triggerRef.current !== null && triggerRef.current.contains(target)) return
          setOpen(false)
        }
        window.addEventListener('keydown', onKeyDown)
        window.addEventListener('resize', onViewportChange)
        document.addEventListener('pointerdown', onPointerDown, true)
        return () => {
          window.removeEventListener('keydown', onKeyDown)
          window.removeEventListener('resize', onViewportChange)
          document.removeEventListener('pointerdown', onPointerDown, true)
        }
      }, [open])

      if (data === null) {
        return h('button', {
          type: 'button',
          disabled: true,
          title: error !== '' ? error : t('loading'),
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            height: 28,
            padding: '0 8px',
            border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: 8,
            background: 'transparent',
            color: 'var(--dsw-alias-label-secondary)',
            fontSize: 12,
            cursor: 'default',
          },
        }, error !== '' ? t('retry') : t('loading'))
      }

      const counts = data.counts
      const total = counts.mcp + counts.skills
      const label = `${t('control')} ${total - counts.disabled}/${total}`
      const sourceLabel = (source) => (source === 'custom' ? t('custom') : (SOURCE_LABELS[source] ?? source))
      const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }
      const effectivePaths = (kind, source) => {
        const bag = data.paths.project !== null ? data.paths.project : data.paths.user
        const list = bag[kind][source]
        return Array.isArray(list) && list.length > 0 ? list.join('  ') : t('none')
      }
      const pathRows = data.project === null
        ? []
        : SOURCES.map((source) => h('div', {
            key: `paths-${source}`,
            style: { ...mono, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
            title: `${sourceLabel(source)} — MCP: ${effectivePaths('mcp', source)} | ${t('skills')}: ${effectivePaths('skills', source)}`,
          }, `${sourceLabel(source)} · MCP: ${effectivePaths('mcp', source)} · ${t('skills')}: ${effectivePaths('skills', source)}`))

      return h('span', {
        ref: triggerRef,
        style: { display: 'inline-flex', minWidth: 0, maxWidth: 260 },
      },
        h('button', {
          type: 'button',
          onClick: toggleMenu,
          'aria-expanded': open ? 'true' : 'false',
          'aria-haspopup': 'dialog',
          title: data.project === null ? t('noProject') : data.project.path,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            height: 28,
            maxWidth: '100%',
            border: '1px solid var(--dsw-alias-border-l1)',
            background: 'transparent',
            color: 'var(--dsw-alias-label-secondary)',
            borderRadius: 8,
            padding: '0 8px',
            fontSize: 12,
            cursor: 'pointer',
          },
        },
          h('svg', {
            width: 16,
            height: 16,
            viewBox: '0 0 16 16',
            fill: 'none',
            'aria-hidden': true,
            style: { flex: '0 0 auto' },
          }, h('path', {
            d: 'M5.5 7.5h5M6 2v2M10 2v2M4 4h8v4a4 4 0 0 1-8 0V4Z',
            stroke: 'currentColor',
            'stroke-width': 1.3,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          })),
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, label),
          counts.disabled > 0 && h('span', {
            'aria-hidden': true,
            style: {
              flex: '0 0 auto',
              width: 5,
              height: 5,
              borderRadius: 999,
              background: 'var(--dsw-alias-state-warn-primary)',
            },
          }),
          h('svg', {
            width: 12,
            height: 12,
            viewBox: '0 0 12 12',
            fill: 'none',
            'aria-hidden': true,
            style: { flex: '0 0 auto', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 120ms ease' },
          }, h('path', {
            d: 'M2.5 4.5 6 8l3.5-3.5',
            stroke: 'currentColor',
            'stroke-width': 1.4,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          })),
        ),
        open && h(PanelPortal, null, h('div', {
          role: 'dialog',
          'aria-label': t('control'),
          style: {
            position: 'fixed',
            left: menu.left,
            bottom: menu.bottom,
            width: menu.width,
            maxHeight: menu.maxHeight,
            boxSizing: 'border-box',
            overflowY: 'auto',
            zIndex: 1100,
            padding: '10px 12px 12px',
            border: `1px solid ${PANEL.border}`,
            borderRadius: 12,
            background: PANEL.bg,
            color: PANEL.text,
            boxShadow: '0 18px 48px rgba(0, 0, 0, 0.45)',
            textAlign: 'left',
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('div', { style: { flex: '1 1 200px', minWidth: 0 } },
              h('div', { style: { fontSize: 12, fontWeight: 700, color: PANEL.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: data.project === null ? t('noProject') : data.project.path },
                `${t('project')}: ${data.project === null ? t('noProject') : data.project.path}`),
              h('div', { style: { fontSize: 11, color: PANEL.muted, marginTop: 2 } },
                data.project !== null && data.project.hasConfig ? t('projectMode') : t('userMode')),
            ),
            data.project !== null && data.project.hasConfig && h(TextButton, { onClick: forget, disabled: busy, tone: true }, t('clearProject')),
            h(TextButton, { onClick: () => bulk(true), disabled: busy || data.project === null, tone: true }, t('enableAll')),
            h(TextButton, { onClick: () => bulk(false), disabled: busy || data.project === null, tone: true }, t('disableAll')),
            h(TextButton, { onClick: load, disabled: busy, tone: true }, t('refresh')),
          ),
          h('div', {
            style: {
              marginTop: 8,
              paddingTop: 8,
              borderTop: `1px solid ${PANEL.divider}`,
              fontSize: 11,
              color: PANEL.muted,
            },
          },
            h('div', { style: { ...mono, wordBreak: 'break-all' } }, `${t('configFile')}: ${data.statePath}`),
            data.project !== null && h('div', { style: { ...mono, marginTop: 2, wordBreak: 'break-all' } },
              `${t('projectConfigPath')}: projects.${data.project.path}`),
            data.project !== null && h('div', { style: { marginTop: 6, fontWeight: 700, color: PANEL.text } }, t('pathsSummary')),
            ...pathRows,
          ),
          error !== '' && h('p', { style: { color: '#ff9a9a', fontSize: 11, margin: '6px 0 0' } }, error),
          data.project !== null && h('div', { style: { marginTop: 8 } },
            h(TextButton, { onClick: () => setShowPaths((value) => !value), disabled: busy, tone: true },
              showPaths ? t('hidePaths') : t('projectPaths')),
            showPaths && h('div', { style: { marginTop: 6 } },
              h('p', { style: { margin: '0 0 4px', fontSize: 11, color: PANEL.muted } }, t('projectPathsHint')),
              ...SOURCES.map((source) => h('div', {
                key: source,
                style: {
                  marginTop: 8,
                  padding: '8px 10px 10px',
                  border: `1px solid ${PANEL.border}`,
                  borderRadius: 8,
                },
              },
                h('div', { style: { fontSize: 12, fontWeight: 600, color: PANEL.text } }, sourceLabel(source)),
                h(PathEditor, {
                  label: t('mcpFiles'),
                  value: pathDrafts[`mcp:${source}`] ?? '',
                  onChange: (text) => setPathDrafts((current) => ({ ...current, [`mcp:${source}`]: text })),
                  tone: true,
                }),
                h(PathEditor, {
                  label: t('skillDirs'),
                  value: pathDrafts[`skills:${source}`] ?? '',
                  onChange: (text) => setPathDrafts((current) => ({ ...current, [`skills:${source}`]: text })),
                  tone: true,
                }),
              )),
              h('div', { style: { marginTop: 8 } },
                h(TextButton, { onClick: saveProjectPaths, disabled: busy, tone: true }, t('savePaths')),
              ),
            ),
          ),
          data.project === null
            ? h('p', { style: { color: PANEL.muted, fontSize: 12 } }, t('noProject'))
            : h(EntryList, {
                entries: data.entries,
                t,
                busy,
                emptyText: t('empty'),
                onToggle: toggle,
                tone: true,
              }),
        )),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'mcp-skill-manager: dictionaries')

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'mcp-skill-manager',
              order: 40,
              label: () => t('title'),
            },
            (props) => h(SettingsSection, { t, close: props.close }),
          ),
        )

        ctx.slots.inject('conversation.input.left', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.left',
              id: 'mcp-skill-manager',
              order: 30,
              label: () => t('control'),
            },
            (props) => h(ComposerControl, { t, sessionId: props.sessionId }),
          ),
        )
      },
    }
  },
})
