import * as React from 'react'
import { pluginId } from './shared.js'
import { DirectoryFlow, directoryFlows, type DirectoryFlowProps } from './picker.js'
import { bindWorkspaceIcons, ConversationPicker, type ConversationPickerProps, type WorkspaceSource } from './workspace-icons.js'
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
  return <section style={{ fontSize: 13, lineHeight: 1.5, maxWidth: 720 }}>
    <UpdatePanel updates={updates} />
    <p style={muted}>在侧栏「工作区」旁点击「添加工作区」，选择「WSL 2 工作区」后即可浏览 Linux 目录。</p>
  </section>
}

interface ClientContext {
  get(name: 'remote.pluginManager'): PluginManager | undefined
  effect(start: () => () => void, label: string): void
  workspaces: { list: WorkspaceSource }
  remoteAccess: { whenAccess(action: string, mount: () => Iterable<() => void>): void }
  slots: {
    inject(name: string, mount: () => () => void): () => void
    register<P extends DirectoryFlowProps | ConversationPickerProps>(info: { name: string; priority: number }, component: React.ComponentType<P>): () => void
    register<P extends object>(info: { name: string; id: string; order?: number; label?: string },
      component: React.ComponentType<P>): () => void
  }
}

export const inject = ['slots', 'workspaces', 'remoteAccess']
export function apply(ctx: ClientContext) {
  ctx.effect(() => bindWorkspaceIcons(ctx.workspaces.list), 'dsh-wsl-bridge: workspace icons')
  ctx.remoteAccess.whenAccess('directoryPicker/pick', function* () {
    yield ctx.slots.inject('conversation.hero.workspace', () =>
      ctx.slots.register({ name: 'conversation.hero.workspace', priority: -10 }, ConversationPicker))
    for (const name of directoryFlows) {
      yield ctx.slots.inject(name, () => ctx.slots.register({ name, priority: -10 }, DirectoryFlow))
    }
  })
  const updates = createUpdates(() => ctx.get('remote.pluginManager'))
  ctx.effect(() => updates.dispose, 'dsh-wsl-bridge: updates')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: pluginId, order: 64, label: 'WSL 2 工作区',
  }, () => <Settings updates={updates} />))
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon', id: pluginId,
  }, Terminal))
}
