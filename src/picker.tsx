import * as React from 'react'
import { Button, IconFolderCloseRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { route, type ConnectionStatus, type Directory } from './shared.js'
import { arrowStyle, arrows, remoteFolder } from './workspace-icons.js'

export const directoryFlows = [
  'sidebar.workspaces.directoryFlow',
  'conversation.hero.workspace.directoryFlow',
  'workspace.picker.directoryFlow',
]

interface DirectoryOwner {
  open: boolean
  busy: boolean
  onPicked(path: string): void
  onCancel(): void
  onError(message: string): void
}

export interface DirectoryFlowProps extends DirectoryOwner {
  renderFactorySlot(name: 'directory.browser' | 'directory.browser.native', props: DirectoryOwner, options: { fallback: null }): React.ReactNode
}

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

// DSH unmounts each interaction when the owner withdraws the request.
export function DirectoryFlow(props: DirectoryFlowProps) {
  return props.open ? <Picker {...props} /> : null
}

function Picker({ renderFactorySlot, open, busy, onPicked, onCancel, onError }: DirectoryFlowProps) {
  const [mode, setMode] = React.useState<'local' | 'wsl'>()
  if (mode === 'local') {
    // DSH Desktop overrides the web host's choice when the preload bridge is present.
    const desktop = (window as Window & { __DSH_DIRECTORY_PICKER__?: { pick?: unknown } }).__DSH_DIRECTORY_PICKER__
    const factory = typeof desktop?.pick === 'function' ? 'directory.browser.native' : 'directory.browser'
    return renderFactorySlot(factory, { open, busy, onPicked, onCancel, onError }, { fallback: null })
  }
  if (mode === 'wsl') {
    return <WslPicker onBack={() => setMode(undefined)} {...{ busy, onPicked, onCancel }} />
  }
  return <Modal open title="添加工作区" closeLabel="关闭" onClose={onCancel}>
    <style>{pickerStyle}</style>
    <div className="dsh-wsl-choices">
      <Button data-modal-autofocus="" disabled={busy} onClick={() => setMode('local')}>
        <IconFolderCloseRegular size={20} />本机文件夹
      </Button>
      <Button disabled={busy} onClick={() => setMode('wsl')}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d={remoteFolder} />
          <path d={arrows} stroke="var(--dsh-wsl-arrows)" strokeWidth="2.2" />
        </svg>
        WSL 2 工作区
      </Button>
    </div>
  </Modal>
}

function WslPicker({ onBack, onPicked, onCancel, busy: adopting }: Pick<DirectoryOwner, 'onPicked' | 'onCancel' | 'busy'> & { onBack: () => void }) {
  const id = React.useId()
  const [names, setNames] = React.useState<string[]>([])
  const [distro, setDistro] = React.useState('')
  const [path, setPath] = React.useState('~')
  const [listing, setListing] = React.useState<Directory>()
  const [pending, setPending] = React.useState<{ path: string; warning: string }>()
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
    active.current = null
    setBusy('')
    setProgress('')
  }

  function run<T>(label: string, job: (signal: AbortSignal) => Promise<T>, done: (result: T) => void) {
    active.current?.abort()
    const controller = active.current = new AbortController()
    setBusy(label)
    setProgress('')
    setPending(undefined)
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
    setPending(undefined)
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

  function pick() {
    if (pending) return onPicked(pending.path)
    run('正在验证项目目录…', signal =>
      request<{ path: string; warning?: string }>(signal, { op: 'pick', distro, path }), result => {
      if (result.warning) setPending({ path: result.path, warning: result.warning })
      else onPicked(result.path)
    })
  }

  function close() {
    if (adopting) return
    cancel()
    onCancel()
  }

  return <Modal open title="添加 WSL 2 工作区" className="dsh-wsl-dialog" contentClassName="dsh-wsl-content"
    closeLabel="关闭" onClose={close}
    footer={<>
      <Button style={{ marginRight: 'auto' }} disabled={adopting} onClick={() => { cancel(); onBack() }}>返回</Button>
      <Button variant="outline" disabled={adopting} onClick={busy ? cancel : close}>取消</Button>
      <Button variant="primary" disabled={!!busy || adopting || !distro || !path} onClick={pick}>
        {adopting ? '正在添加…' : pending ? '继续添加' : '添加工作区'}
      </Button>
    </>}>
    <style>{pickerStyle}</style>
    <fieldset className="dsh-wsl-fields" disabled={!!busy || adopting}>
      <label htmlFor={id + '-distro'}>发行版</label>
      <select id={id + '-distro'} value={distro} disabled={!names.length} onChange={event => choose(event.target.value)}>
        {names.map(name => <option key={name}>{name}</option>)}
      </select>
      <Button variant="outline" onClick={refresh}>刷新</Button>
      <label htmlFor={id + '-path'}>目录</label>
      <input id={id + '-path'} value={path} disabled={!distro} placeholder="/home/me/project" spellCheck={false}
        onKeyDown={event => {
          if (event.key === 'Enter' && path && !event.nativeEvent.isComposing) {
            event.preventDefault()
            browse(path)
          }
        }}
        onChange={event => {
          setPath(event.target.value)
          setListing(undefined)
          setPending(undefined)
          setError('')
        }} />
      <Button variant="outline" disabled={!distro || !path} onClick={() => browse(path)}>浏览</Button>
      {listing && <div className="dsh-wsl-list">
        <div>
          <Button size="sm" disabled={path === '/'} onClick={() => browse(path.slice(0, path.lastIndexOf('/')) || '/')}>上一级</Button>
          <Button size="sm" onClick={() => browse(listing.home)}>主目录</Button>
        </div>
        <div key={listing.path} className="dsh-wsl-folders">
          {listing.folders.map(name => <Button key={name} size="sm" title={name}
            onClick={() => browse((path === '/' ? '' : path) + '/' + name)}>
            <IconFolderCloseRegular size={16} /><span>{name}</span>
          </Button>)}
          {!listing.folders.length && <p>没有可显示的子目录，可直接添加当前目录。</p>}
          {listing.truncated && <p>仅显示前 500 个子目录，其他目录可直接输入路径。</p>}
        </div>
      </div>}
    </fieldset>
    <div className="dsh-wsl-hint" role="status">
      {busy ? progress || busy : listing ? '隐藏目录和符号链接可直接输入路径。' : '输入 Linux 路径或从主目录浏览。首次连接会自动准备所需组件。'}
    </div>
    {listing && !listing.sandbox && <div role="alert">未检测到 Linux 沙箱。受限命令将被拒绝，请检查 bubblewrap 或 Landlock。</div>}
    {(pending || listing?.warning) && <div role="alert">文件搜索暂不可用，其他功能可以继续使用。{pending?.warning ?? listing?.warning}</div>}
    {error && <div role="alert">{error}</div>}
  </Modal>
}

const pickerStyle = `
${arrowStyle}
.dsh-wsl-choices { display: grid; gap: 4px }
.dsh-wsl-choices button, .dsh-wsl-folders button { justify-content: flex-start; gap: 10px; width: 100% }
.dsh-wsl-choices button { height: 42px; padding: 0 10px }
.dsh-wsl-choices button::after { content: ''; margin-left: auto; width: 6px; height: 6px;
  border: solid var(--dsw-alias-label-tertiary); border-width: 1.5px 1.5px 0 0; transform: rotate(45deg) }
.dsh-wsl-choices svg, .dsh-wsl-folders svg { flex: none; color: var(--dsw-alias-label-secondary) }
[role="dialog"].dsh-wsl-dialog { width: min(548px,100%); max-height: 100%; font-size: 14px }
.dsh-wsl-content { overflow-y: auto }
.dsh-wsl-fields { margin: 0; padding: 0; border: none; min-width: 0; display: grid;
  align-items: center; grid-template-columns: auto minmax(0,1fr) auto; gap: 12px 10px }
.dsh-wsl-fields input, .dsh-wsl-fields select, .dsh-wsl-list { border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px }
.dsh-wsl-fields input, .dsh-wsl-fields select { box-sizing: border-box; min-width: 0; height: 36px;
  background: var(--dsw-alias-bg-layer-2); font: inherit; color: inherit; padding: 0 10px }
.dsh-wsl-list { grid-column: 1/-1; min-width: 0; padding: 4px }
.dsh-wsl-folders { overflow-y: auto; max-height: clamp(56px, 100vh - 390px, 230px); padding-top: 4px; border-top: 1px solid var(--dsw-alias-border-l2) }
.dsh-wsl-folders span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.dsh-wsl-hint, .dsh-wsl-folders p { margin: 10px 0 0; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary) }
.dsh-wsl-folders p { margin: 8px 10px }
.dsh-wsl-dialog [role="alert"] { margin-top: 8px; overflow-wrap: anywhere; font-size: 13px; line-height: 1.6 }
`
