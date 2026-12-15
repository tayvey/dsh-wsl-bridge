import { scopeParentOf } from "@deepseek-ai/dsh-scope";
import * as bash from "@deepseek-ai/dsh-tool-bash";
import { hostId, wslTarget } from "./paths.js";
function bindSessions(ctx, workspaces) {
  const shells = /* @__PURE__ */ new Map();
  const pending = /* @__PURE__ */ new Map();
  const lifetime = new AbortController();
  async function unmount(agent) {
    const current = shells.get(agent);
    shells.delete(agent);
    await current?.fiber.dispose();
  }
  async function bind(agent, signal) {
    const { session } = agent;
    const local = ctx.workingDirectory.get(session);
    const target = wslTarget(local);
    if (!target) {
      if (shells.has(agent)) await unmount(agent);
      return;
    }
    if (ctx.toolExecHosts.allowHostSwitch) throw new Error("WSL \u5DE5\u4F5C\u533A\u9700\u8981\u5173\u95ED allowHostSwitch\u3002");
    const host = await workspaces.register(target.distro, signal);
    signal.throwIfAborted();
    const selected = ctx.toolExecHosts.selectionOf(session);
    if (selected?.host !== host || selected.cwd !== target.cwd) {
      const result = await ctx.toolExecHosts.set(session, { host, cwd: target.cwd });
      if (result?.host !== host || result.cwd !== target.cwd) {
        throw new Error("\u5DE5\u4F5C\u533A\u7684 Linux \u8DEF\u5F84\u5DF2\u6539\u53D8\uFF0C\u8BF7\u91CD\u65B0\u6DFB\u52A0\u5B9E\u9645\u76EE\u5F55\u3002");
      }
    }
    signal.throwIfAborted();
    const preset = scopeParentOf(agent);
    const current = shells.get(agent);
    if (current) {
      if (current.preset === preset) return;
      await unmount(agent);
    }
    const hasBash = !!ctx.tools.get("bash", agent);
    const offerBash = !hasBash && !!ctx.tools.get("pwsh", agent);
    if (offerBash && !agent.ctx.get("shell")) throw new Error("\u5F53\u524D DSH \u914D\u7F6E\u7F3A\u5C11 shell \u670D\u52A1\uFF0C\u65E0\u6CD5\u542F\u7528 WSL Bash\u3002");
    const fiber = agent.ctx.inject(offerBash ? bash.inject : ["tools"], (scope) => {
      scope.tools.restrict({ deny: ["pwsh"] });
      if (offerBash) {
        bash.apply(scope);
        scope.systemPrompt.section({
          name: "tool:pwsh",
          order: scope.systemPrompt.getSectionOrder("TOOL_PWSH"),
          text: "This workspace runs on Linux in WSL 2. Use Bash and absolute Linux paths for workspace commands and skill resources."
        });
      }
    });
    shells.set(agent, { fiber, preset });
    try {
      await fiber;
    } catch (error) {
      await unmount(agent);
      throw error;
    }
  }
  function sync(agent, signal) {
    const control = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
    const run = async () => {
      control.throwIfAborted();
      await bind(agent, control);
    };
    const task = (pending.get(agent) ?? Promise.resolve()).then(run, run);
    pending.set(agent, task);
    return task.finally(() => {
      if (pending.get(agent) === task) pending.delete(agent);
    });
  }
  ctx.on("agent/created", async ({ agent, signal }) => {
    await sync(agent, signal);
  }, { prepend: true });
  ctx.on("agent/disposed", ({ agent }) => {
    void unmount(agent).catch((error) => ctx.logger.warn("WSL \u4F1A\u8BDD\u6E05\u7406\u5931\u8D25 %s", String(error)));
  });
  ctx.on("working-directory/access", async ({ agent, signal }, next) => {
    const cwd = await next();
    await sync(agent, signal);
    return cwd;
  }, { prepend: true });
  ctx.on("tools/pre-execute", async (exec, next) => {
    if (!exec.agent) return next();
    const { session } = exec.agent;
    const target = wslTarget(ctx.workingDirectory.get(session));
    if (!target) return next();
    if (exec.name === "run_code") {
      return { kind: "deny", reason: "\u5F53\u524D DSH \u7684 PTC \u89E3\u91CA\u5668\u8FD0\u884C\u5728 Windows\u3002\u8BF7\u5728\u6B64 WSL \u5DE5\u4F5C\u533A\u4F7F\u7528\u6807\u51C6\u9884\u8BBE\u3002" };
    }
    const selected = ctx.toolExecHosts.selectionOf(session);
    const host = hostId(target.distro);
    if (selected?.host !== host || selected.cwd !== target.cwd || exec.definition?.host !== "independent" && (exec.host?.id !== host || exec.host.cwd !== target.cwd)) {
      return { kind: "deny", reason: "\u5DE5\u4F5C\u533A\u5C1A\u672A\u8FDE\u63A5\u5230\u6B63\u786E\u7684 WSL \u76EE\u5F55\uFF0C\u5DF2\u963B\u6B62\u5728\u5176\u4ED6\u73AF\u5883\u6267\u884C\u3002" };
    }
    return next();
  }, { prepend: true });
  ctx.effect(() => async () => {
    lifetime.abort();
    await Promise.allSettled([...pending.values()]);
    await Promise.all([...shells.keys()].map(unmount));
  }, "dsh-wsl-bridge: session tools");
  for (const agent of ctx.agents.list()) {
    void sync(agent).catch((error) => ctx.logger.warn("WSL \u5DE5\u4F5C\u533A\u8FDE\u63A5\u5931\u8D25 %s", String(error)));
  }
}
export {
  bindSessions
};
