import { Context } from '@deepseek-ai/cordis'
import type { SkillRegistry, SkillViewOptions } from '@deepseek-ai/dsh-skill'
import { uncPath, wslTarget } from './paths.js'
import type { Workspaces } from './workspaces.js'

// Typert invokes SessionSkillCatalog.list with the gateway's context, even
// for a saved session without a live agent. Preserve the preset scope.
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
        .map(skill => {
          // Give the preview service a distro-qualified address. The skill tool
          // and slash invocation still use the unmodified Linux registry.
          if (skill.resourceBase?.kind !== 'directory' || !skill.path?.startsWith('/')) return skill
          try {
            return { ...skill, path: uncPath({ distro: target.distro, cwd: skill.path }) }
          } catch {
            // Linux-only filenames can still be invoked without a preview.
            const { path, ...summary } = skill
            return summary
          }
        })
    },
  }
  ctx.provide('skills', catalog)
}
