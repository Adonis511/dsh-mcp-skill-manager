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

    const NS = 'dsh-mcp-skill-manager'
    const API = '/mcp-skill-manager/api'
    const SOURCES = ['cursor', 'vscode', 'codex', 'claude', 'dsh']
    const SOURCE_LABELS = {
      cursor: 'Cursor',
      vscode: 'VS Code',
      codex: 'Codex',
      claude: 'Claude Code',
      dsh: 'DSH',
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
    function Switch(props) {
      const { checked, onChange, disabled, label } = props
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
          border: '1px solid var(--dsw-alias-border-l2)',
          background: checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-bg-layer-2)',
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
      const { entry, t, busy, onToggle } = props
      const meta = [entry.sourceLabel]
      if (entry.native === true) meta.push(t('native'))
      if (entry.level === 'project') meta.push('project')
      return h('div', {
        style: {
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          padding: '8px 0',
          borderTop: '1px solid var(--dsw-alias-border-l1)',
        },
      },
        h('div', { style: { minWidth: 0, flex: '1 1 auto' } },
          h('div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              color: 'var(--dsw-alias-label-primary)',
              fontSize: 13,
              fontWeight: 600,
            },
          },
            h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, entry.name),
            h('span', {
              style: {
                fontSize: 11,
                fontWeight: 500,
                color: 'var(--dsw-alias-label-secondary)',
                border: '1px solid var(--dsw-alias-border-l1)',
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
              color: 'var(--dsw-alias-label-secondary)',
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
              color: 'var(--dsw-alias-label-secondary)',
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
          label: `${entry.name} ${entry.enabled ? t('on') : t('off')}`,
          onChange: (next) => onToggle(entry, next),
        }),
      )
    }

    /** Grouped switch list shared by both surfaces. */
    function EntryList(props) {
      const { entries, t, busy, onToggle, emptyText } = props
      if (entries.length === 0) {
        return h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, margin: '8px 0' } }, emptyText)
      }
      const mcp = entries.filter((entry) => entry.kind === 'mcp')
      const skills = entries.filter((entry) => entry.kind === 'skills')
      return h('div', null,
        mcp.length > 0 && h('div', { style: { marginTop: 8 } },
          h('div', { style: { fontSize: 11, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--dsw-alias-label-secondary)' } }, t('mcp')),
          ...mcp.map((entry) => h(EntryRow, { key: entry.id, entry, t, busy, onToggle })),
        ),
        skills.length > 0 && h('div', { style: { marginTop: 12 } },
          h('div', { style: { fontSize: 11, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--dsw-alias-label-secondary)' } }, t('skills')),
          ...skills.map((entry) => h(EntryRow, { key: entry.id, entry, t, busy, onToggle })),
        ),
      )
    }

    /** Small text button. */
    function TextButton(props) {
      const { onClick, children, disabled } = props
      return h('button', {
        type: 'button',
        onClick,
        disabled: disabled === true,
        style: {
          border: '1px solid var(--dsw-alias-border-l2)',
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-primary)',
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
      const { label, value, onChange } = props
      return h('label', { style: { display: 'block', marginTop: 8 } },
        h('span', { style: { display: 'block', fontSize: 12, color: 'var(--dsw-alias-label-secondary)', marginBottom: 4 } }, label),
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
            color: 'var(--dsw-alias-label-primary)',
            background: 'var(--dsw-alias-bg-layer-2)',
            border: '1px solid var(--dsw-alias-border-l2)',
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

    /** Compact control under the message box. */
    function ComposerDock(props) {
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

      if (data === null) {
        return h('div', { style: { padding: '2px 14px', fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
          error !== '' ? error : t('loading'))
      }

      const counts = data.counts
      const label = `${t('control')} · ${counts.mcp + counts.skills - counts.disabled}/${counts.mcp + counts.skills}`
      return h('div', { style: { padding: '2px 12px 4px' } },
        h('button', {
          type: 'button',
          onClick: () => setOpen((value) => !value),
          'aria-expanded': open ? 'true' : 'false',
          title: data.project === null ? t('noProject') : data.project.path,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            maxWidth: '100%',
            border: '1px solid var(--dsw-alias-border-l1)',
            background: 'transparent',
            color: 'var(--dsw-alias-label-secondary)',
            borderRadius: 999,
            padding: '2px 10px',
            fontSize: 11,
            cursor: 'pointer',
          },
        },
          h('span', {
            'aria-hidden': true,
            style: {
              display: 'inline-block',
              width: 6,
              height: 6,
              borderRadius: 999,
              background: counts.disabled > 0 ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-state-success-primary)',
            },
          }),
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, label),
          h('span', { 'aria-hidden': true, style: { transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 120ms ease' } }, '▾'),
        ),
        open && h('div', {
          style: {
            marginTop: 6,
            padding: '10px 12px 12px',
            border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: 10,
            background: 'var(--dsw-alias-bg-layer-1)',
            maxHeight: 340,
            overflowY: 'auto',
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('div', { style: { flex: '1 1 200px', minWidth: 0 } },
              h('div', { style: { fontSize: 11, fontWeight: 700, color: 'var(--dsw-alias-label-primary)' } },
                `${t('project')}: ${data.project === null ? t('noProject') : data.project.path}`),
              h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginTop: 2 } },
                data.project !== null && data.project.hasConfig ? t('projectMode') : t('userMode')),
            ),
            data.project !== null && data.project.hasConfig && h(TextButton, { onClick: forget, disabled: busy }, t('clearProject')),
            h(TextButton, { onClick: () => bulk(true), disabled: busy || data.project === null }, t('enableAll')),
            h(TextButton, { onClick: () => bulk(false), disabled: busy || data.project === null }, t('disableAll')),
            h(TextButton, { onClick: load, disabled: busy }, t('refresh')),
          ),
          error !== '' && h('p', { style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 11, margin: '6px 0 0' } }, error),
          data.project !== null && h('div', { style: { marginTop: 8 } },
            h(TextButton, { onClick: () => setShowPaths((value) => !value), disabled: busy },
              showPaths ? t('hidePaths') : t('projectPaths')),
            showPaths && h('div', { style: { marginTop: 6 } },
              h('p', { style: { margin: '0 0 4px', fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('projectPathsHint')),
              ...SOURCES.map((source) => h('div', {
                key: source,
                style: {
                  marginTop: 8,
                  padding: '8px 10px 10px',
                  border: '1px solid var(--dsw-alias-border-l1)',
                  borderRadius: 8,
                },
              },
                h('div', { style: { fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, SOURCE_LABELS[source]),
                h(PathEditor, {
                  label: t('mcpFiles'),
                  value: pathDrafts[`mcp:${source}`] ?? '',
                  onChange: (text) => setPathDrafts((current) => ({ ...current, [`mcp:${source}`]: text })),
                }),
                h(PathEditor, {
                  label: t('skillDirs'),
                  value: pathDrafts[`skills:${source}`] ?? '',
                  onChange: (text) => setPathDrafts((current) => ({ ...current, [`skills:${source}`]: text })),
                }),
              )),
              h('div', { style: { marginTop: 8 } },
                h(TextButton, { onClick: saveProjectPaths, disabled: busy }, t('savePaths')),
              ),
            ),
          ),
          data.project === null
            ? h('p', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 } }, t('noProject'))
            : h(EntryList, {
                entries: data.entries,
                t,
                busy,
                emptyText: t('empty'),
                onToggle: toggle,
              }),
        ),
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

        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.composer.dock',
              id: 'mcp-skill-manager',
              order: 20,
              label: () => t('control'),
            },
            (props) => h(ComposerDock, { t, sessionId: props.sessionId }),
          ),
        )
      },
    }
  },
})
