import { Context } from "@deepseek-ai/cordis";
import { uncPath, wslTarget } from "./paths.js";
function bindSkillCatalog(ctx, workspaces) {
  const root = ctx[Context.root];
  if (ctx[Context.isolate].skills === root[Context.isolate].skills) return;
  const catalog = {
    async list(options = {}) {
      const skills = root.get("skills");
      if (!skills) throw new Error("DSH \u6280\u80FD\u670D\u52A1\u5C1A\u672A\u5C31\u7EEA\u3002");
      const target = options.cwd && !options.host && wslTarget(options.cwd);
      if (!target) return skills.list(options);
      const host = await workspaces.register(target.distro, options.signal);
      const items = await skills.list({ ...options, host, cwd: target.cwd });
      return items.filter(({ resourceBase: base }) => !base || base.kind === "url" || base.kind === "directory" && base.host === host).map((skill) => {
        if (skill.resourceBase?.kind !== "directory" || !skill.path?.startsWith("/")) return skill;
        try {
          return { ...skill, path: uncPath({ distro: target.distro, cwd: skill.path }) };
        } catch {
          const { path, ...summary } = skill;
          return summary;
        }
      });
    }
  };
  ctx.provide("skills", catalog);
}
export {
  bindSkillCatalog
};
