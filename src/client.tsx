import * as React from 'react'
import { pluginId, route, type ConnectionStatus, type Directory, type WorkspaceResult } from './shared.js'
import { createUpdates, currentVersion, type PluginManager, type ReleaseNotes, type ReleaseTag, type Updates } from './updates.js'

const accent = 'var(--dsw-alias-accent-primary, #3569df)'
const border = '1px solid var(--dsw-alias-border-l2, #8885)'
const muted = { fontSize: 12, color: 'var(--dsw-alias-label-secondary, currentColor)', lineHeight: 1.6 }
const control: React.CSSProperties = {
  border, borderRadius: 8, font: 'inherit', background: 'transparent', color: 'inherit',
  padding: '7px 10px', minWidth: 0,
}
const button = { ...control, cursor: 'pointer', whiteSpace: 'nowrap' } as const
const row = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } as const

async function request<T>(signal: AbortSignal, body?: object): Promise<T> {
  const url = new URL(route.slice(1), document.baseURI)
  const response = await window.fetch(url, {
    signal, cache: 'no-store', mode: 'same-origin',
    ...body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {},
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data?.error ?? `请求失败 (${response.status})`)
  return data
}

function Terminal({ size, active }: { size: number; active: boolean }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={active ? 2 : 1.7} strokeLinecap="round" strokeLinejoin="round">
    <rect x="2.5" y="4" width="19" height="16" rx="3" />
    <path d="m7 9 3 3-3 3m6 0h4" />
  </svg>
}

function NotesPanel({ tags, updates }: { tags: ReleaseTag[]; updates: Updates }) {
  const id = React.useId()
  const [open, setOpen] = React.useState(false)
  const [tag, setTag] = React.useState(tags[0]!)
  const [cache, setCache] = React.useState<Record<string, ReleaseNotes | undefined>>({})
  const notes = cache[tag.name]

  React.useEffect(() => {
    if (!open || notes) return
    const controller = new AbortController()
    void updates.loadNotes(tag, controller.signal).then(result => {
      if (!controller.signal.aborted) setCache(previous => ({ ...previous, [tag.name]: result }))
    })
    return () => controller.abort()
  }, [open, notes, tag, updates])

  return (
    <>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
        style={{ font: 'inherit', color: accent, cursor: 'pointer', padding: 0, border: 0, background: 'none' }}>
        {open ? '收起更新内容' : '查看更新内容'}
      </button>
      <div id={id} hidden={!open} style={{ border, borderRadius: 10, padding: '10px 14px', flex: '0 0 100%', minWidth: 0,
        boxSizing: 'border-box', color: 'var(--dsw-alias-label-primary, inherit)', fontSize: 13 }}>
        {open && <>
          {tags.length > 1
            ? <select aria-label="更新内容版本" value={tag.name} style={{ ...button, padding: '2px 6px' }}
                onChange={event => setTag(tags[event.currentTarget.selectedIndex]!)}>
                {tags.map(item => <option key={item.name} value={item.name} style={{ background: 'Canvas', color: 'CanvasText' }}>
                  v{item.version}{item.version === currentVersion ? '（当前）' : item === tags[0] ? '（最新）' : ''}
                </option>)}
              </select>
            : <strong>v{tag.version}</strong>}
          <div role="status" style={{ marginTop: 6, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
            maxHeight: 240, overflowY: 'auto', userSelect: 'text' }}>
            {!notes ? '正在读取更新内容…' : 'error' in notes
              ? <>{notes.error} <button type="button" style={button}
                  onClick={() => setCache({ ...cache, [tag.name]: undefined })}>重试</button></>
              : notes.text || '此版本暂无更新说明。'}
          </div>
        </>}
      </div>
    </>
  )
}

function UpdatePanel({ updates }: { updates: Updates }) {
  const state = React.useSyncExternalStore(updates.subscribe, updates.getSnapshot)
  const [copyStatus, setCopyStatus] = React.useState('')
  const busy = state.phase === 'checking' || state.phase === 'installing'
  React.useEffect(() => { void updates.check() }, [updates])

  const copy = async (spec: string) => {
    try {
      await window.navigator.clipboard.writeText(spec)
      setCopyStatus('已复制')
    } catch {
      setCopyStatus('请手动复制下方地址')
    }
  }
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={row}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 500 }}>WSL 2 工作区</h2>
        <span style={{ ...muted, marginRight: 'auto' }} aria-label={'当前版本 ' + currentVersion}>v{currentVersion}</span>
        <button type="button" disabled={busy} style={{ ...button, padding: '4px 10px', opacity: busy ? 0.55 : 1 }}
          onClick={() => { setCopyStatus(''); void updates.check() }}>检查更新</button>
      </div>
      <div style={{ ...muted, marginTop: 5 }}>
        {(state.phase === 'available' || state.phase === 'manual') &&
          <div style={{ ...row, margin: '12px 0 5px' }}>
            <div role="status" style={{ flex: 1, color: 'var(--dsw-alias-label-primary, inherit)', fontSize: 14, fontWeight: 600 }}>
              发现新版本 v{state.release.version} · {state.release.source}
            </div>
            {state.phase === 'available'
              ? <button type="button" style={{ ...button, background: accent, color: '#fff', borderColor: 'transparent' }}
                onClick={() => void updates.install()}>更新至 v{state.release.version}</button>
              : <button type="button" style={button} onClick={() => void copy(state.release.spec)}>
                  {copyStatus || '复制安装地址'}
                </button>}
          </div>}
        <div style={{ ...row, alignItems: 'baseline' }}>
          <span role="status">{state.message}</span>
          {'release' in state && state.release.tags.length > 0 &&
            <NotesPanel tags={state.release.tags} updates={updates} />}
        </div>
        {state.phase === 'manual' && <code style={{ display: 'block', userSelect: 'all', overflowWrap: 'anywhere',
          border, borderRadius: 6, padding: '4px 8px', marginTop: 5 }}>{state.release.spec}</code>}
      </div>
    </div>
  )
}

function Settings({ updates }: { updates: Updates }) {
  const [names, setNames] = React.useState<string[]>([])
  const [distro, setDistro] = React.useState('')
  const [path, setPath] = React.useState('~')
  const [listing, setListing] = React.useState<Directory>()
  const [added, setAdded] = React.useState<WorkspaceResult>()
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [progress, setProgress] = React.useState('')
  const active = React.useRef<AbortController | null>(null)

  // Most operations finish before the first poll. Slow connections show real
  // bootstrap progress, without changing the lifetime of the workspace request.
  React.useEffect(() => {
    if (!busy || !distro) return
    const monitor = new AbortController()
    const { signal } = monitor
    async function poll() {
      try {
        const status = await request<ConnectionStatus>(signal, { op: 'status', distro })
        if (!signal.aborted) setProgress(status.progress ?? '')
      } catch {
        // The original request reports any connection error.
      }
      if (!signal.aborted) timer = window.setTimeout(poll, 750)
    }
    let timer = window.setTimeout(poll, 500)
    return () => { window.clearTimeout(timer); monitor.abort() }
  }, [busy, distro])

  function cancel() {
    active.current?.abort()
    setBusy('')
    setProgress('')
  }

  function run<T>(label: string, job: (signal: AbortSignal) => Promise<T>, done: (result: T) => void) {
    active.current?.abort()
    const controller = active.current = new AbortController()
    setBusy(label)
    setProgress('')
    setAdded(undefined)
    setError('')
    void job(controller.signal).then(result => {
      if (!controller.signal.aborted) done(result)
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason))
    }).finally(() => {
      if (!controller.signal.aborted) setBusy('')
    })
  }

  function choose(value: string) {
    setDistro(value)
    setPath('~')
    setListing(undefined)
    setError('')
    setAdded(undefined)
  }

  function refresh() {
    run('正在查找 WSL 2 发行版…', signal => request<{ distros: string[] }>(signal), ({ distros }) => {
      setNames(distros)
      choose(distros.includes(distro) ? distro : distros[0] ?? '')
      if (!distros.length) setError('未找到 WSL 2 发行版。请在 Windows 运行 wsl.exe -l -v 检查版本。')
    })
  }

  React.useEffect(() => {
    refresh()
    return () => active.current?.abort()
  }, [])

  function browse(value: string) {
    run('正在读取 Linux 目录…', signal => request<Directory>(signal, { op: 'browse', distro, path: value }), data => {
      setPath(data.path)
      setListing(data)
    })
  }

  function add() {
    run('正在验证并添加工作区…', signal => request<WorkspaceResult>(signal, { op: 'add', distro, path }), setAdded)
  }

  return <section style={{ fontSize: 13, lineHeight: 1.5, maxWidth: 720 }}>
    <UpdatePanel updates={updates} />
    <p style={{ ...muted, margin: '0 0 16px' }}>选择发行版和项目目录。新会话将在该发行版内运行 Bash、读写文件并加载项目和用户技能。</p>
    <fieldset disabled={!!busy} style={{
      margin: 0, padding: 16, border, borderRadius: 14, display: 'grid', gap: 12, minWidth: 0,
      background: 'var(--dsw-alias-settings-card-fill, transparent)',
    }}>
      <div style={row}>
        <label htmlFor="wsl-distro">发行版</label>
        <select id="wsl-distro" value={distro} style={{ ...control, flex: 1 }} disabled={!names.length}
          onChange={event => choose(event.currentTarget.value)}>
          {names.map(name => <option key={name} value={name} style={{ color: 'CanvasText', background: 'Canvas' }}>{name}</option>)}
        </select>
        <button style={button} type="button" onClick={refresh}>刷新</button>
      </div>
      <form style={row} onSubmit={event => { event.preventDefault(); if (distro && path) browse(path) }}>
        <label htmlFor="wsl-path">目录</label>
        <input id="wsl-path" value={path} placeholder="/home/me/project" disabled={!distro}
          style={{ ...control, flex: '1 1 180px', fontFamily: 'monospace' }} spellCheck={false}
          onChange={event => { setPath(event.currentTarget.value); setListing(undefined); setAdded(undefined); setError('') }} />
        <button type="submit" style={button} disabled={!distro || !path}>浏览</button>
      </form>
      {listing && <>
        <div style={row}>
          <button type="button" style={button} disabled={path === '/'} onClick={() => browse(path.slice(0, path.lastIndexOf('/')) || '/')}>上一级</button>
          <button type="button" style={button} onClick={() => browse(listing.home)}>主目录</button>
          <span style={muted}>隐藏目录和符号链接可直接输入路径</span>
        </div>
        <div style={{ border, borderRadius: 9, maxHeight: 228, overflow: 'auto' }}>
          {listing.folders.map(name => <button key={name} type="button"
            style={{ ...button, border: 0, display: 'block', width: '100%', textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}
            onClick={() => browse((path === '/' ? '' : path) + '/' + name)}>
            <span aria-hidden="true" style={{ marginRight: 10, opacity: .55 }}>▸</span>{name}
          </button>)}
          {!listing.folders.length && <div style={{ ...muted, padding: 10 }}>没有可显示的子目录，可直接添加当前目录。</div>}
        </div>
        {listing.truncated && <div style={muted}>只显示前 500 个子目录，其他目录可直接输入。</div>}
        {!listing.sandbox && <div role="alert">未检测到 Linux 沙箱。受限命令将被拒绝，请检查 bubblewrap 或 Landlock。</div>}
      </>}
      <div style={{ ...row, justifyContent: 'space-between' }}>
        <span style={muted}>首次连接会自动准备所需组件，后续可离线复用。</span>
        <button type="button" disabled={!distro || !path} onClick={add}
          style={{ ...button, background: accent, color: 'white', border: 0, opacity: !distro || !path || busy ? .6 : 1 }}>添加工作区</button>
      </div>
    </fieldset>
    <div role="status" style={{ ...row, marginTop: 12, overflowWrap: 'anywhere' }}>
      {busy && <><span>{progress || busy}</span>
        <button style={button} type="button" onClick={cancel}>取消</button></>}
      {added && <>{added.created ? '已添加' : '工作区已存在'}「{added.title}」。请在左侧工作区列表中打开会话。</>}
    </div>
    {(added?.warning || listing?.warning) && <p role="alert" style={{ ...muted, overflowWrap: 'anywhere' }}>
      文件搜索暂不可用，其他功能可以继续使用。{added?.warning || listing?.warning} 重新启动 DSH 后会再次尝试。
    </p>}
    {error && <p role="alert" style={{ overflowWrap: 'anywhere' }}>{error}</p>}
  </section>
}

interface ClientContext {
  get(name: 'remote.pluginManager'): PluginManager | undefined
  effect(start: () => () => void, label: string): void
  slots: {
    inject(name: string, mount: () => () => void): void
    register<P extends object>(info: { name: string; id: string; order?: number; label?: string },
      component: React.ComponentType<P>): () => void
  }
}

export const inject = ['slots']
export function apply(ctx: ClientContext) {
  const updates = createUpdates(() => ctx.get('remote.pluginManager'))
  ctx.effect(() => updates.dispose, 'dsh-wsl-bridge: updates')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: pluginId, order: 64, label: 'WSL 2 工作区',
  }, () => <Settings updates={updates} />))
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon', id: pluginId,
  }, Terminal))
}
