import type { Context, Fiber } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { scopeParentOf, type ScopeKey } from '@deepseek-ai/dsh-scope'
import type {} from '@deepseek-ai/dsh-tool-exec-host'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import * as bash from '@deepseek-ai/dsh-tool-bash'
import { hostId, wslTarget } from './paths.js'
import type { Workspaces } from './workspaces.js'

export function bindSessions(ctx: Context, workspaces: Workspaces) {
  const shells = new Map<Agent, { fiber: Fiber; preset?: ScopeKey }>()
  const pending = new Map<Agent, Promise<void>>()
  const lifetime = new AbortController()

  async function unmount(agent: Agent) {
    const current = shells.get(agent)
    shells.delete(agent)
    await current?.fiber.dispose()
  }

  async function bind(agent: Agent, signal: AbortSignal) {
    const { session } = agent
    const local = ctx.workingDirectory.get(session)
    const target = wslTarget(local)
    if (!target) {
      if (shells.has(agent)) await unmount(agent)
      return
    }
    if (ctx.toolExecHosts.allowHostSwitch) throw new Error('WSL 工作区需要关闭 allowHostSwitch。')
    const host = await workspaces.register(target.distro, signal)
    signal.throwIfAborted()
    const selected = ctx.toolExecHosts.selectionOf(session)
    if (selected?.host !== host || selected.cwd !== target.cwd) {
      const result = await ctx.toolExecHosts.set(session, { host, cwd: target.cwd })
      if (result?.host !== host || result.cwd !== target.cwd) {
        throw new Error('工作区的 Linux 路径已改变，请重新添加实际目录。')
      }
    }
    signal.throwIfAborted()
    const preset = scopeParentOf(agent)
    const current = shells.get(agent)
    if (current) {
      if (current.preset === preset) return
      await unmount(agent)
    }

    // Windows presets normally expose pwsh, which cannot run on a Linux exec host.
    // Keep an existing native bash and respect presets without a shell tool.
    const hasBash = !!ctx.tools.get('bash', agent)
    const offerBash = !hasBash && !!ctx.tools.get('pwsh', agent)
    if (offerBash && !agent.ctx.get('shell')) throw new Error('当前 DSH 配置缺少 shell 服务，无法启用 WSL Bash。')
    const fiber = agent.ctx.inject(offerBash ? bash.inject : ['tools'], scope => {
      scope.tools.restrict({ deny: ['pwsh'] })
      if (offerBash) {
        bash.apply(scope)
        // Replace inherited Windows-only guidance for this agent and its children.
        scope.systemPrompt.section({
          name: 'tool:pwsh',
          order: scope.systemPrompt.getSectionOrder('TOOL_PWSH'),
          text: 'This workspace runs on Linux in WSL 2. Use Bash and absolute Linux paths for workspace commands and skill resources.',
        })
      }
    })
    shells.set(agent, { fiber, preset })
    try { await fiber } catch (error) {
      await unmount(agent)
      throw error
    }
  }

  function sync(agent: Agent, signal?: AbortSignal) {
    const control = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
    const run = async () => {
      control.throwIfAborted()
      await bind(agent, control)
    }
    const task = (pending.get(agent) ?? Promise.resolve()).then(run, run)
    pending.set(agent, task)
    return task.finally(() => { if (pending.get(agent) === task) pending.delete(agent) })
  }

  // Serial creation is awaited by DSH before it releases the first turn, including on resume.
  ctx.on('agent/created', async ({ agent, signal }) => { await sync(agent, signal) }, { prepend: true })
  ctx.on('agent/disposed', ({ agent }) => {
    void unmount(agent).catch(error => ctx.logger.warn('WSL 会话清理失败 %s', String(error)))
  })
  ctx.on('working-directory/access', async ({ agent, signal }, next) => {
    const cwd = await next()
    await sync(agent, signal)
    return cwd
  }, { prepend: true })

  // A workspace move clears DSH's host projection. Never let a pending change
  // or a stale tool step send a WSL command to a Windows executor.
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (!exec.agent) return next()
    const { session } = exec.agent
    const target = wslTarget(ctx.workingDirectory.get(session))
    if (!target) return next()
    if (exec.name === 'run_code') {
      return { kind: 'deny', reason: '当前 DSH 的 PTC 解释器运行在 Windows。请在此 WSL 工作区使用标准预设。' }
    }
    const selected = ctx.toolExecHosts.selectionOf(session)
    const host = hostId(target.distro)
    if (selected?.host !== host || selected.cwd !== target.cwd ||
        (exec.definition?.host !== 'independent' &&
          (exec.host?.id !== host || exec.host.cwd !== target.cwd))) {
      return { kind: 'deny', reason: '工作区尚未连接到正确的 WSL 目录，已阻止在其他环境执行。' }
    }
    return next()
  }, { prepend: true })
  ctx.effect(() => async () => {
    lifetime.abort()
    await Promise.allSettled([...pending.values()])
    await Promise.all([...shells.keys()].map(unmount))
  }, 'dsh-wsl-bridge: session tools')

  for (const agent of ctx.agents.list()) {
    void sync(agent).catch(error => ctx.logger.warn('WSL 工作区连接失败 %s', String(error)))
  }
}
