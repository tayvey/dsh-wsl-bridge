import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import {
  SubprocessExecutableNotFoundError, SubprocessRuntime,
  type SubprocessSpawnSpec, type SubprocessTerminalSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { dirname } from 'node:path'
import { hostId, sameTarget, wslTarget } from './paths.js'
import { wslExecutable } from './transport.js'

// The desktop terminal controller asks agent.ctx for a PTY provider. Cordis
// traces calls back to that exact agent, even with several sessions open.
class AgentTerminals extends SubprocessRuntime {
  private get windows() {
    const service = this.ctx[Context.root].get('subprocess')
    if (!service) throw new Error('DSH 本机进程服务尚未就绪。')
    return service
  }

  private target() {
    const agent = scopeOf(this.ctx) as Agent | undefined
    if (!agent?.session) return
    const directories = this.ctx.get('workingDirectory')!
    const target = wslTarget(directories.get(agent.session))
    if (!target) return
    const selected = directories.host(agent.session)
    if (selected?.id !== hostId(target.distro) || selected.cwd !== target.cwd) {
      throw new Error('WSL 工作区尚未连接，无法启动终端。')
    }
    return { ...target, sessionId: agent.id }
  }

  async terminalEnvironment(signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (!this.target()) return this.windows.terminalEnvironment(signal)
    return { platform: 'posix' as const, defaultShell: '/bin/bash' }
  }

  async resolveExecutable(command: string, env?: Readonly<Record<string, string>>, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (!this.target()) return this.windows.resolveExecutable(command, env, signal)
    if (command === 'bash' || command === '/bin/bash') return '/bin/bash'
    throw new SubprocessExecutableNotFoundError('WSL 工作区的交互终端仅支持 Bash。')
  }

  spawn(spec: SubprocessSpawnSpec) {
    if (this.target()) throw new Error('WSL 会话中的命令需要通过执行主机运行。')
    return this.windows.spawn(spec)
  }

  async spawnTerminal(spec: SubprocessTerminalSpawnSpec) {
    const target = this.target()
    const cwd = wslTarget(spec.cwd)
    if (!target && !cwd) return this.windows.spawnTerminal(spec)
    // Accept only the exact interactive user-shell launch. Never unwrap a
    // confined agent terminal, arbitrary process or another session's cwd.
    if (!target || !cwd || !sameTarget(target, cwd) || spec.env?.DSH_SESSION_ID !== target.sessionId ||
        Object.keys(spec.env).length !== 1 || spec.argv.length !== 2 ||
        spec.argv[0] !== '/bin/bash' || spec.argv[1] !== '-i') {
      throw new Error('仅支持在当前 WSL 工作区打开用户 Bash 终端。')
    }
    const exe = wslExecutable()
    return this.windows.spawnTerminal({
      ...spec, cwd: dirname(exe), shellActivity: false,
      argv: [exe, '--distribution', target.distro, '--cd', target.cwd, '--exec', '/bin/bash', '-il'],
    })
  }
}

export function bindTerminals(ctx: Context) {
  if (ctx[Context.isolate].subprocess !== ctx[Context.root][Context.isolate].subprocess) {
    new AgentTerminals(ctx)
  }
}
