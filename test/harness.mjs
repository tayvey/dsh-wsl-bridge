import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as ToolExecHost from '@deepseek-ai/dsh-tool-exec-host'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import * as ToolSearch from '@deepseek-ai/dsh-tool-fs-search'
import * as ToolPwsh from '@deepseek-ai/dsh-tool-pwsh'
import * as ShellEnv from '@deepseek-ai/dsh-shell-env'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillFileSystem from '@deepseek-ai/dsh-skill-filesystem'
import * as ToolSkill from '@deepseek-ai/dsh-tool-skill'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Pwsh from '@deepseek-ai/dsh-pwsh-sandbox'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import { join } from 'node:path'
import { Workspaces } from '../lib/workspaces.js'
import { bindPreviews } from '../lib/preview.js'
import { WslExecHosts } from '../lib/file-tools.js'
import { bindSessions } from '../lib/sessions.js'
import { bindSkillCatalog } from '../lib/catalog.js'
import { catalogContexts } from './catalog.mjs'
import * as Bridge from '../lib/index.js'

export async function harness({ discover, transport, stateDir, tools, fileMode } = {}) {
  const ctx = new Context()
  try {
    if (stateDir) {
      await ctx.plugin(Storage)
      await ctx.plugin(JsonStorage, { root: join(stateDir, 'storage') })
      await ctx.plugin(Domain, { backend: 'json' })
      await ctx.plugin(Persistence, { root: join(stateDir, 'sessions') })
    }
    await mountAgentLoopTestDependencies(ctx, { workingDirectory: true, tools })
    if (stateDir) await ctx.plugin(WorkspaceRegistry)
    const desktop = stateDir && process.platform === 'win32'
    if (!desktop) await ctx.plugin(WslExecHosts)
    const toolHosts = ctx.plugin(ToolExecHost, ToolExecHost.Config({}))
    await ctx.plugin(LocalSubprocess)
    await ctx.plugin(Sandbox)
    await ctx.plugin(SandboxPolicy, { mode: fileMode ?? 'workspace-write' })
    await ctx.plugin(ShellEnv)
    await ctx.plugin(Pwsh)
    await ctx.plugin(ToolPwsh)
    const { bridge, catalog, isolate } = catalogContexts(ctx)
    // The testkit's bare local fs advertises no confinement. For a bound
    // remote tool, only this capability flag enables DSH's policy resolver.
    const toolScope = fileMode ? ctx.isolate('fs') : ctx
    if (fileMode) toolScope.provide('fs', { sandboxMode: fileMode })
    await toolScope.plugin(ToolFs, ToolFs.Config({}))
    await ctx.plugin(ToolSearch, ToolSearch.Config({ sampleOverCapGlobResults: false }))
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(SkillFileSystem, { watch: false })
    await ctx.plugin(ToolSkill)
    let route
    if (desktop) {
      ctx.provide('connection', { fetch: { register(value) { route = value } } })
      await bridge.plugin(Bridge)
    } else {
      const workspaces = new Workspaces(bridge, discover, transport)
      bindPreviews(bridge, workspaces)
      ctx.effect(() => () => workspaces.dispose())
      bindSkillCatalog(bridge, workspaces)
      bindSessions(ctx, workspaces)
      route = { path: '/api/dsh-wsl-bridge/workspaces', fetch: Bridge.controller(workspaces) }
    }
    await toolHosts
    const loop = await mountAgentLoopTestHarness(desktop
      ? isolate('agent-loop') : ctx)
    let serial = 0
    return {
      ctx,
      catalog,
      previews: isolate('workspace-files').get('fs'),
      isolate,
      async request(body, signal) {
        const request = new Request('http://localhost' + route.path, {
          signal, ...body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {},
        })
        const response = await route.fetch(request)
        const value = await response.json()
        if (!response.ok) throw new Error(value.error)
        return value
      },
      agent: cwd => loop.create('wsl-test-' + ++serial, {}, { cwd }),
      async call(agent, name, args) {
        const { results } = await ctx.tools.execute({
          agent, signal: AbortSignal.timeout(20000),
          calls: [{ type: 'tool-call', id: 'call-' + ++serial, name, arguments: JSON.stringify(args) }],
        })
        const result = results[0].result
        return { error: result.isError, text: result.content.map(block => block.text).join('\n') }
      },
      close: () => ctx.fiber.dispose(),
    }
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}
