import { z } from "zod";
import { pluginId, route } from "./shared.js";
import { bindSessions } from "./sessions.js";
import { bindPreviews } from "./preview.js";
import { WslExecHosts } from "./file-tools.js";
import { Workspaces } from "./workspaces.js";
import { bindSkillCatalog } from "./catalog.js";
import { bindTerminals } from "./terminal.js";
const name = pluginId;
const inject = ["connection", "workspaceRegistry", "workingDirectory", "agents", "tools"];
const distro = z.string().min(1).max(256);
const action = z.union([z.object({
  op: z.enum(["browse", "pick", "add"]),
  distro,
  path: z.string().min(1).max(4096)
}).strict(), z.object({ op: z.literal("status"), distro }).strict()]);
function controller(workspaces) {
  return async (request) => {
    const headers = { "Cache-Control": "no-store" };
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(32e4)]);
    try {
      if (request.method === "GET") {
        return Response.json({ distros: await workspaces.list(signal) }, { headers });
      }
      if (!request.headers.get("content-type")?.startsWith("application/json")) {
        return Response.json({ error: "\u8BF7\u4F7F\u7528 JSON \u8BF7\u6C42\u3002" }, { status: 415, headers });
      }
      const parsed = action.safeParse(await request.json());
      if (!parsed.success) throw new Error("\u8BF7\u5148\u9009\u62E9\u53D1\u884C\u7248\u5E76\u586B\u5199\u76EE\u5F55\u3002");
      if (parsed.data.op === "status") return Response.json(workspaces.status(parsed.data.distro), { headers });
      const { op, distro: distro2, path } = parsed.data;
      const value = op === "browse" ? await workspaces.directory(distro2, path, true, signal) : await workspaces[op](distro2, path, signal);
      return Response.json(value, { headers });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return Response.json({ error: message }, { status: 400, headers });
    }
  };
}
async function apply(ctx) {
  new WslExecHosts(ctx, { ...WslExecHosts.Config(), connectTimeoutMs: 3e5 });
  const workspaces = new Workspaces(ctx);
  ctx.effect(() => () => workspaces.dispose(), "dsh-wsl-bridge: execution hosts");
  if (process.platform === "win32") {
    bindSkillCatalog(ctx, workspaces);
    bindPreviews(ctx, workspaces);
    bindTerminals(ctx);
    ctx.inject(["toolExecHosts"], (scope) => bindSessions(scope, workspaces));
    await workspaces.migrateTitles().catch((error) => ctx.logger.warn("\u65E0\u6CD5\u8BFB\u53D6\u65E7\u7248\u5DE5\u4F5C\u533A\u540D\u79F0 %s", String(error)));
  }
  ctx.connection.fetch.register({
    path: route,
    methods: ["GET", "POST"],
    requestBody: "buffered",
    fetch: controller(workspaces)
  });
}
export {
  apply,
  controller,
  inject,
  name
};
