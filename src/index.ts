import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import { z } from 'zod'
import { pluginId, route } from './shared.js'
import { bindSessions } from './sessions.js'
import { bindPreviews } from './preview.js'
import { WslExecHosts } from './file-tools.js'
import { Workspaces } from './workspaces.js'
import { bindSkillCatalog } from './catalog.js'
import { bindTerminals } from './terminal.js'

export const name = pluginId
export const inject = ['connection', 'workspaceRegistry', 'workingDirectory', 'agents', 'tools']

const distro = z.string().min(1).max(256)
const action = z.union([z.object({
  op: z.enum(['browse', 'pick', 'add']),
  distro,
  path: z.string().min(1).max(4096),
}).strict(), z.object({ op: z.literal('status'), distro }).strict()])

export function controller(workspaces: Workspaces) {
  return async (request: Request) => {
    const headers = { 'Cache-Control': 'no-store' }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(320_000)])
    try {
      if (request.method === 'GET') {
        return Response.json({ distros: await workspaces.list(signal) }, { headers })
      }
      if (!request.headers.get('content-type')?.startsWith('application/json')) {
        return Response.json({ error: '请使用 JSON 请求。' }, { status: 415, headers })
      }
      const parsed = action.safeParse(await request.json())
      if (!parsed.success) throw new Error('请先选择发行版并填写目录。')
      if (parsed.data.op === 'status') return Response.json(workspaces.status(parsed.data.distro), { headers })
      const { op, distro, path } = parsed.data
      const value = op === 'browse'
        ? await workspaces.directory(distro, path, true, signal)
        : await workspaces[op](distro, path, signal)
      return Response.json(value, { headers })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return Response.json({ error: message }, { status: 400, headers })
    }
  }
}

export async function apply(ctx: Context) {
  new WslExecHosts(ctx, { ...WslExecHosts.Config(), connectTimeoutMs: 300_000 })
  const workspaces = new Workspaces(ctx)
  ctx.effect(() => () => workspaces.dispose(), 'dsh-wsl-bridge: execution hosts')
  if (process.platform === 'win32') {
    bindSkillCatalog(ctx, workspaces)
    bindPreviews(ctx, workspaces)
    bindTerminals(ctx)
    ctx.inject(['toolExecHosts'], scope => bindSessions(scope, workspaces))
    await workspaces.migrateTitles().catch(error => ctx.logger.warn('无法读取旧版工作区名称 %s', String(error)))
  }
  ctx.connection.fetch.register({
    path: route, methods: ['GET', 'POST'], requestBody: 'buffered', fetch: controller(workspaces),
  })
}
