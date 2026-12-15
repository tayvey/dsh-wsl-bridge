import { Context } from '@deepseek-ai/cordis'
import type { SkillRegistry, SkillViewOptions } from '@deepseek-ai/dsh-skill'
import { wslTarget } from './paths.js'
import type { Workspaces } from './workspaces.js'

// The desktop "/" menu asks the session controller for skills using only the
// Windows cwd. Its dedicated Cordis scope shares the original registry and
// preset scope, including for a saved session that has no live agent yet.
export function bindSkillCatalog(ctx: Context, workspaces: Pick<Workspaces, 'register'>) {
  const root = ctx[Context.root]
  if (ctx[Context.isolate].skills === root[Context.isolate].skills) return

  const catalog: Pick<SkillRegistry, 'list'> = {
    async list(options: SkillViewOptions = {}) {
      const skills = root.get('skills')
      if (!skills) throw new Error('DSH 技能服务尚未就绪。')
      const target = options.cwd && !options.host && wslTarget(options.cwd)
      if (!target) return skills.list(options)

      const host = await workspaces.register(target.distro, options.signal)
      const items = await skills.list({ ...options, host, cwd: target.cwd })
      // Match dsh-tool-skill's visibility rules when allowHostSwitch is false.
      return items.filter(({ resourceBase: base }) =>
        !base || base.kind === 'url' || (base.kind === 'directory' && base.host === host))
    },
  }
  ctx.provide('skills', catalog)
}
