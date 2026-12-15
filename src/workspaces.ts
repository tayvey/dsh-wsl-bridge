import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ExecHostContext } from '@deepseek-ai/dsh-exec-host'
import type {} from '@deepseek-ai/dsh-workspace'
import { z } from 'zod'
import { checkLinuxPath, hostId, linuxPath, sameTarget, uncPath, wslTarget } from './paths.js'
import { listDistributions, wslTransport } from './transport.js'
import type { ConnectionStatus, Directory, WorkspaceResult } from './shared.js'

const listing = z.object({
  path: z.string(), folders: z.array(z.string()), truncated: z.boolean(), ripgrep: z.boolean(),
})

// DSH serializes this function and runs it inside the Linux daemon. Keep it self-contained.
export async function inspectDirectory({ path, browse }: { path: string; browse: boolean }, host: ExecHostContext) {
  const canonical = await host.fs.realpath(path)
  if (!(await host.fs.stat(canonical)).isDirectory()) throw new Error('请选择文件夹。')
  const folders = browse
    ? (await host.fs.readdir(canonical, { withFileTypes: true }))
      .filter(item => item.isDirectory() && !item.name.startsWith('.'))
      .map(item => item.name).sort()
    : []
  return { path: canonical, folders: folders.slice(0, 500), truncated: folders.length > 500, ripgrep: !!host.ripgrep }
}

export class Workspaces {
  private readonly registrations = new Map<string, () => void>()
  private readonly connections = new Map<string, ConnectionStatus>()
  private readonly inspect
  private readonly lifetime = new AbortController()
  private readonly pending = new Map<string, Promise<WorkspaceResult>>()

  constructor(private readonly ctx: Context, private readonly discover = listDistributions,
    private readonly transport = wslTransport) {
    this.inspect = ctx.execHosts.define(inspectDirectory, { result: listing })
  }

  dispose() {
    this.lifetime.abort()
    for (const dispose of this.registrations.values()) dispose()
    this.registrations.clear()
    this.connections.clear()
  }

  async migrateTitles() {
    for (const workspace of this.ctx.workspaceRegistry.list()) {
      if (this.lifetime.signal.aborted) return
      try {
        const target = wslTarget(workspace.path)
        if (!target) continue
        const title = posix.basename(target.cwd) || '/'
        // v0.1.0 generated this exact title. Leave user renames untouched.
        if (workspace.title === `${title} · WSL ${target.distro}`) await workspace.setTitle(title)
      } catch (error) {
        this.ctx.logger.warn('无法更新 WSL 工作区名称 %s', String(error))
      }
    }
  }

  status(distro: string): ConnectionStatus {
    return this.connections.get(hostId(distro)) ?? {}
  }

  async list(signal?: AbortSignal) {
    const control = signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal
    const names = await this.discover(control)
    control.throwIfAborted()
    return names
  }

  async register(distro: string, signal?: AbortSignal) {
    const id = hostId(distro)
    const hosts = this.ctx.execHosts
    if (!this.registrations.has(id)) {
      const installed = (await this.list(signal)).find(name => hostId(name) === id)
      if (!installed) throw new Error(`未找到 WSL 2 发行版 “${distro}”，请检查 wsl.exe -l -v。`)
      if (!this.registrations.has(id)) {
        const transport = this.transport(installed, undefined, state => {
          if (!this.lifetime.signal.aborted) this.connections.set(id, state)
        })
        const remove = hosts.register({ handle: hosts.handle(id), displayName: 'WSL 2 · ' + installed }, transport)
        this.registrations.set(id, remove)
      }
    }
    return hosts.handle(id)
  }

  async directory(distro: string, requested: string, browse: boolean, signal: AbortSignal): Promise<Directory> {
    const handle = await this.register(distro, signal)
    const caps = await this.ctx.execHosts.capabilities(handle, { signal })
    if (caps.platform !== 'linux') throw new Error('WSL 执行进程没有运行在 Linux 中。')
    const path = requested === '~' ? caps.home : requested.startsWith('~/') ? caps.home + requested.slice(1) : requested
    // Let Linux resolve symlinks before processing any ".." components.
    const result = await this.inspect(handle, { path: checkLinuxPath(path), browse }, {
      signal, sandbox: { mode: 'read-only', workspaceRoot: caps.home },
    })
    const warning = result.ripgrep ? undefined : this.status(distro).warning ?? '此发行版缺少可用的 ripgrep。'
    return { ...result, path: linuxPath(result.path), home: caps.home, sandbox: caps.sandbox.enforcement === 'full', warning }
  }

  private async selection(distro: string, path: string, signal: AbortSignal) {
    const { path: cwd, warning } = await this.directory(distro, path, false, signal)
    signal.throwIfAborted()
    this.lifetime.signal.throwIfAborted()
    const target = { distro, cwd }
    // Windows realpath keeps the two WSL server aliases distinct.
    const existing = this.ctx.workspaceRegistry.list().find(workspace => {
      const candidate = wslTarget(workspace.path)
      return candidate && sameTarget(candidate, target)
    })
    return { cwd, path: existing?.path ?? uncPath(target), existing, warning }
  }

  // Native directory flows own workspace creation and session selection.
  async pick(distro: string, requested: string, signal: AbortSignal) {
    const { path, warning } = await this.selection(distro, requested, signal)
    return { path, warning }
  }

  // Keep the original add endpoint for clients loaded before an upgrade.
  async add(distro: string, path: string, signal: AbortSignal): Promise<WorkspaceResult> {
    const { path: picked, cwd, existing, warning } = await this.selection(distro, path, signal)
    if (existing) return { created: false, title: existing.title, path: picked, warning }
    const key = hostId(distro) + '/' + cwd
    const inflight = this.pending.get(key)
    if (inflight) return { ...await inflight, created: false }
    const operation = this.create(picked, cwd).then(result => warning ? { ...result, warning } : result)
    this.pending.set(key, operation)
    try { return await operation } finally { this.pending.delete(key) }
  }

  private async create(path: string, cwd: string) {
    const registry = this.ctx.workspaceRegistry
    const existing = await registry.resolveByPath(path)
    this.lifetime.signal.throwIfAborted()
    const workspace = existing ?? await registry.create(path, posix.basename(cwd) || '/')
    return { created: !existing, title: workspace.title, path: workspace.path }
  }
}
