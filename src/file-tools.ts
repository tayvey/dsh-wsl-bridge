import { AsyncLocalStorage } from 'node:async_hooks'
import type { Context } from '@deepseek-ai/cordis'
import ExecHostRegistry, { type Config, type ExecHostContext, type ExecHostDefineOptions, type ExecHostFunction,
  type ExecHostHandlers, type ExecHostRunner, type ExecHostValue } from '@deepseek-ai/dsh-exec-host'
import { fileOperation, type FileOperationRequest, type FileOperationResults } from '@deepseek-ai/dsh-util-file-operations'
import type { FsVersion } from '@deepseek-ai/dsh-fs'
import { z } from 'zod'

type Edit = Extract<FileOperationRequest, { op: 'edit' }>
type Basis = FileOperationResults['load']
type Patch = { path: string; version: string; crlf: boolean; start: number; tail: number; middle: string }
type Runner = ExecHostRunner<FileOperationRequest, unknown>

// The daemon supplies DSH's own atomic, version-checked filesystem, including
// the sandbox policy of this exact call. Neither mutation is retried on error.
async function commitChange({ path, version, crlf, start, tail, middle }: Patch, host: ExecHostContext) {
  const target = await host.files.resolve(path)
  if (host.files.processPath(target) !== path) throw Object.assign(new Error('文件路径已变化。'), { code: 'FS_STALE_VERSION' })
  const raw = await host.files.readText(target, host.signal)
  const before = raw.replace(/\r\n/g, '\n')
  const after = before.slice(0, start) + middle + before.slice(before.length - tail)
  // Match the line-ending restore step of DSH's store. The same guarded
  // provider checks the version after our read, just before publication.
  const data = Buffer.from(crlf ? after.replace(/\r?\n/g, '\r\n') : after)
  const result = await host.files.writeBytes(target, data, { kind: 'replaceIfVersion', version: version as FsVersion }, host.signal)
  return { version: result.version }
}

async function compactEdit({ path, edit, expected }: Edit, host: ExecHostContext) {
  const target = await host.files.resolve(path)
  if (host.files.processPath(target) !== path) throw Object.assign(new Error('文件路径已变化。'), { code: 'FS_STALE_VERSION' })
  const intent = expected === undefined ? undefined : { version: expected as FsVersion }
  const { before, after, version } = await host.files.editText(target, edit, intent, host.signal)
  // The literal edit has succeeded. Use the native string search to find
  // the changed span, including every match of a replace-all operation.
  const needle = edit.oldString.replaceAll('\r\n', '\n')
  const start = before.indexOf(needle)
  const end = (edit.replaceAll ? before.lastIndexOf(needle) : start) + needle.length
  const tail = before.length - end
  if (start < 0 || start + tail > after.length ||
      !after.startsWith(before.slice(0, start)) || !after.endsWith(before.slice(end))) {
    return { version, before, start: 0, tail: 0, middle: after }
  }
  return { version, before, start, tail, middle: after.slice(start, after.length - tail) }
}

// DSH has already checked the complete patch and computed the desired result.
// Send the middle slice, retaining DSH's store when little would be saved.
function replacement(before: string, after: string) {
  if (after.length < 4096) return
  let start = 0, tail = 0
  const length = Math.min(before.length, after.length)
  while (start < length && before.charCodeAt(start) === after.charCodeAt(start)) start++
  while (start + tail < length && before.charCodeAt(before.length - tail - 1) === after.charCodeAt(after.length - tail - 1)) tail++
  if (start + tail > after.length / 2) return { start, tail, middle: after.slice(start, after.length - tail) }
}

interface PatchCall {
  host: string
  snapshots: Map<string, Basis>
  bytes: number
  current?: Basis & { path: string }
}

// Presets create their own tool-fs instances. Extend the registry this plugin
// supplies so they all keep DSH's original tools and approval pipeline.
export class WslExecHosts extends ExecHostRegistry {
  private readonly optimize: (run: Runner) => Runner

  constructor(ctx: Context, config: Config) {
    super(ctx, config)
    this.optimize = fileRunners(ctx, super.define.bind(this))
  }

  override define<A extends ExecHostValue, T, H extends ExecHostHandlers = Record<never, never>>(
    fn: ExecHostFunction<A, NoInfer<H>>, options: ExecHostDefineOptions<T, H>,
  ): ExecHostRunner<A, T> {
    const run = super.define(fn, options)
    if (fn !== fileOperation || options.handlers) return run
    return this.optimize(run as Runner) as typeof run
  }
}

function fileRunners(ctx: Context, define: ExecHostRegistry['define']) {
  const calls = new AsyncLocalStorage<PatchCall>()
  ctx.on('tools/execute', (exec, next) => {
    if (exec.name !== 'apply_patch' || !exec.host?.id.startsWith('wsl2:')) return next()
    return calls.run({ host: exec.host.id, snapshots: new Map(), bytes: 0 }, next)
  })
  const load = define<FileOperationRequest, Basis>(fileOperation, { result: z.object({
    content: z.string(), crlf: z.boolean(), version: z.string(),
  }) })
  const commit = define(commitChange, { result: z.object({ version: z.string() }) })
  const edit = define(compactEdit, { result: z.object({
    version: z.string(), before: z.string(), start: z.number(), tail: z.number(), middle: z.string(),
  }) })
  function optimize(run: Runner): Runner {
    return async (handle, request, options) => {
      if (!handle.startsWith('wsl2:')) return run(handle, request, options)
      if (request.op === 'edit') {
        const { before, version, start, tail, middle } = await edit(handle, request, options)
        return { before, version, after: before.slice(0, start) + middle + before.slice(before.length - tail) }
      }
      const call = calls.getStore()
      if (!call || call.host !== handle) return run(handle, request, options)
      if (request.op === 'read') {
        // Preflight already needs LF text. Fetch its version and newline style
        // at the same time, keeping a bounded, per-dispatch snapshot.
        const basis = await load(handle, { ...request, op: 'load', verb: 'patch', expected: undefined }, options)
        // Preflight will normalize one time. Preserve unusual CR-CR-LF bytes.
        if (basis.content.includes('\r\n')) return run(handle, request, options)
        call.bytes += 2 * basis.content.length
        if (call.bytes <= 16 * 1024 * 1024) call.snapshots.set(request.path, basis)
        return basis.content
      }
      if (request.op === 'stat') {
        const result = await run(handle, request, options) as FileOperationResults['stat']
        if (call.snapshots.get(request.path)?.version !== result?.version) call.snapshots.delete(request.path)
        return result
      }
      if (request.op === 'load' && request.verb === 'patch' && !request.destination) {
        const basis = call.snapshots.get(request.path)
        call.snapshots.delete(request.path)
        const loaded = basis && (request.expected === undefined || request.expected === basis.version)
          ? basis : await load(handle, request, options)
        call.current = { path: request.path, ...loaded }
        return loaded
      }
      if (request.op === 'store' && request.verb === 'patch') {
        const basis = call.current
        call.current = undefined
        if (basis && basis.path === request.path && basis.version === request.version && basis.crlf === request.crlf) {
          const delta = replacement(basis.content, request.content)
          if (delta) return commit(handle, { path: request.path, version: basis.version, crlf: basis.crlf, ...delta }, options)
        }
      }
      return run(handle, request, options)
    }
  }
  return optimize
}
