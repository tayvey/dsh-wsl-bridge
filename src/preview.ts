import { Context } from '@deepseek-ai/cordis'
import type { ExecHostContext, ExecHostHandle } from '@deepseek-ai/dsh-exec-host'
import type { FileSystem, FsTarget, FsVersion } from '@deepseek-ai/dsh-fs'
import { posix } from 'node:path'
import { z } from 'zod'
import { uncPath, wslTarget } from './paths.js'
import { workspaceWatches } from './watch.js'
import type { Workspaces } from './workspaces.js'

// Only workspace-files receives this provider. DSH still owns session access,
// directory confinement, file type checks, page limits and native actions.
type PreviewFiles = Pick<FileSystem, 'resolve' | 'lstat' | 'stat' | 'contains' | 'fileUrl' |
  'processPath' | 'processPathFromHostPath' | 'listDir' | 'streamText' | 'readBytes' | 'readByteRange' | 'watch'>
type Location = { distro: string; path: string; cwd: string }
type Remote = { handle: ExecHostHandle; distro: string; real: string }

function location(path: string, cwd?: string): Location | undefined {
  const base = cwd && wslTarget(cwd)
  const direct = wslTarget(path)
  if (direct) return { distro: direct.distro, path: direct.cwd, cwd: '/' }
  if (!base || /^[a-z]:|^[\\/]{2}/iu.test(path)) return
  // Preserve '..' through symlinks until Linux resolves the actual path.
  return { distro: base.distro, path: path.replaceAll('\\', '/'), cwd: base.cwd }
}

const info = z.object({
  type: z.enum(['file', 'directory', 'other']), version: z.string(), size: z.number().optional(),
})
const entry = z.object({ name: z.string(), type: z.enum(['file', 'directory', 'other']), size: z.number().optional() })

// The desktop needs only type, name and file size. Do not resolve and transfer
// two absolute paths and a version for every child of a large directory.
async function children({ path, limit }: { path: string; limit: number }, host: ExecHostContext) {
  const names = (await host.fs.readdir(path, { withFileTypes: true }))
    .sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit + 1)
  const entries = []
  for (let i = 0; i < names.length; i += 32) {
    host.signal.throwIfAborted()
    entries.push(...await Promise.all(names.slice(i, i + 32).map(async item => {
      if (item.isDirectory()) return { name: item.name, type: 'directory' }
      if (item.isFile() || item.isSymbolicLink()) {
        try {
          const stat = await host.fs.stat(host.path.join(path, item.name))
          if (stat.isFile()) return { name: item.name, type: 'file', size: stat.size }
          if (stat.isDirectory()) return { name: item.name, type: 'directory' }
        } catch (error) {
          if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
        }
      }
      return { name: item.name, type: 'other' }
    })))
  }
  return entries
}

async function windowBytes({ path, offset, length }: { path: string; offset: number; length: number }, host: ExecHostContext) {
  const file = await host.fs.open(path, 'r')
  try {
    const stats = await file.stat({ bigint: true })
    if (!stats.isFile()) throw new Error('只能预览普通文件。')
    const size = Number(stats.size)
    const version = [stats.dev, stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs].join(':')
    const bytes = Buffer.alloc(Math.max(0, Math.min(length, size - offset)))
    let filled = 0
    while (filled < bytes.length) {
      host.signal.throwIfAborted()
      const read = await file.read(bytes, filled, bytes.length - filled, offset + filled)
      if (!read.bytesRead) break
      filled += read.bytesRead
    }
    return { data: bytes.subarray(0, filled), version, eof: filled < length || offset + filled >= size }
  } finally {
    await file.close()
  }
}

export function previewFiles(ctx: Context, workspaces: Pick<Workspaces, 'register'>, local: FileSystem): PreviewFiles {
  const hosts = ctx.execHosts
  const watch = workspaceWatches(ctx)
  const resolve = hosts.define(async ({ path, cwd }: Location, host) => {
    const target = await host.files.resolve(path, { cwd })
    return { display: target.displayPath, real: host.files.processPath(target) }
  }, { result: z.object({ display: z.string(), real: z.string() }) })
  const lstat = hosts.define(async ({ path, cwd }: Location, host) => await host.files.lstat(path, { cwd }),
    { result: info.extend({ type: z.enum(['file', 'directory', 'other', 'symlink']) }).optional() })
  const stat = hosts.define(async (path: string, host) => host.files.stat(await host.files.resolve(path)),
    { result: info.optional() })
  const list = hosts.define(children, { result: z.array(entry) })
  const bytes = hosts.define(windowBytes, { result: z.object({
    data: z.instanceof(Uint8Array), version: z.string(), eof: z.boolean(),
  }) })
  const whole = hosts.define(async ({ path, limit }: { path: string; limit: number }, host) =>
    host.files.readBytes(await host.files.resolve(path), host.signal, limit), { result: z.instanceof(Uint8Array) })
  const remote = new WeakMap<FsTarget, Remote>()
  const options = (signal?: AbortSignal) => ({
    signal: signal ?? new AbortController().signal, sandbox: { mode: 'read-only' as const, workspaceRoot: '/' },
  })
  function targetOf(handle: ExecHostHandle, distro: string, real: string, display: string) {
    const target: FsTarget = {
      targetKey: (handle + '\0' + real) as FsTarget['targetKey'],
      displayPath: '\\\\wsl.localhost\\' + distro + display.replaceAll('/', '\\'),
    }
    remote.set(target, { handle, distro, real })
    return target
  }
  async function* text(file: Remote, signal?: AbortSignal) {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    const length = 128 * 1024
    let initial: string | undefined
    for (let offset = 0; ; offset += length) {
      const { data, version, eof } = await bytes(file.handle, { path: file.real, offset, length }, options(signal))
      initial ??= version
      if (initial !== version) throw Object.assign(new Error('文件已更新，请重新打开预览。'), { code: 'FS_STALE_VERSION' })
      try {
        if (!offset && data.subarray(0, 8192).includes(0)) throw new Error('包含二进制内容。')
        yield decoder.decode(data, { stream: !eof })
      } catch (cause) {
        throw Object.assign(new Error('文件不是 UTF-8 文本。', { cause }), { code: 'FS_NOT_TEXT' })
      }
      if (eof) return
    }
  }
  return {
    async resolve(path, opts) {
      const loc = location(path, opts?.cwd)
      if (!loc) return local.resolve(path, opts)
      const handle = await workspaces.register(loc.distro, opts?.signal)
      const { display, real } = await resolve(handle, loc, options(opts?.signal))
      return targetOf(handle, loc.distro, real, display)
    },
    async lstat(path, opts, signal) {
      const loc = location(path, opts?.cwd)
      if (!loc) return local.lstat(path, opts, signal)
      const value = await lstat(await workspaces.register(loc.distro, signal), loc, options(signal))
      return value && { ...value, version: value.version as FsVersion }
    },
    async stat(target, signal) {
      const file = remote.get(target)
      if (!file) return local.stat(target, signal)
      const value = await stat(file.handle, file.real, options(signal))
      return value && { ...value, version: value.version as FsVersion }
    },
    contains(parent, child) {
      const root = remote.get(parent), file = remote.get(child)
      if (!root && !file) return local.contains(parent, child)
      return !!root && !!file && root.handle === file.handle &&
        (file.real === root.real || file.real.startsWith(root.real === '/' ? '/' : root.real + '/'))
    },
    fileUrl(target) {
      const file = remote.get(target)
      return file ? 'file://' + file.real.split('/').map(encodeURIComponent).join('/') : local.fileUrl(target)
    },
    processPath(target) {
      const file = remote.get(target)
      return file ? uncPath({ distro: file.distro, cwd: file.real }) : local.processPath(target)
    },
    processPathFromHostPath: path => local.processPathFromHostPath(path),
    async listDir(target, signal) {
      const file = remote.get(target)
      if (!file) return local.listDir(target, signal)
      const service = ctx[Context.root].get('workspaceFiles') as { config?: { maxEntries?: number } } | undefined
      const limit = service?.config?.maxEntries ?? 2000
      const entries = await list(file.handle, { path: file.real, limit }, options(signal))
      return entries.map(item => {
        const path = posix.join(file.real, item.name)
        return { ...item, target: targetOf(file.handle, file.distro, path, path) }
      })
    },
    async streamText(target, signal) {
      const file = remote.get(target)
      return file ? text(file, signal) : local.streamText(target, signal)
    },
    async readBytes(target, signal, maxBytes) {
      const file = remote.get(target)
      if (!file) return local.readBytes(target, signal, maxBytes)
      try {
        return await whole(file.handle, { path: file.real, limit: maxBytes }, options(signal))
      } catch (error) {
        const code = (error as { remote?: { code?: string } }).remote?.code
        if (code === 'FS_TOO_LARGE') throw Object.assign(new Error('文件超过预览上限。'), { code })
        throw error
      }
    },
    async readByteRange(target, range, signal) {
      const file = remote.get(target)
      if (!file) return local.readByteRange(target, range, signal)
      return (await bytes(file.handle, { path: file.real, ...range }, options(signal))).data
    },
    async watch(target, changed, signal) {
      const file = remote.get(target)
      return file ? watch(file.handle, file.real, changed, signal) : local.watch(target, changed, signal)
    },
  }
}

export function bindPreviews(ctx: Context, workspaces: Workspaces) {
  const root = ctx[Context.root]
  if (ctx[Context.isolate].fs === root[Context.isolate].fs) return
  const local = root.get('fs')
  if (!local) throw new Error('DSH 本机文件服务尚未就绪。')
  ctx.provide('fs', previewFiles(ctx, workspaces, local))
}
