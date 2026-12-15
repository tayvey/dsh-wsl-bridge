import { Context } from "@deepseek-ai/cordis";
import { scopeOf } from "@deepseek-ai/dsh-scope";
import {
  SubprocessExecutableNotFoundError,
  SubprocessRuntime
} from "@deepseek-ai/dsh-subprocess";
import { dirname } from "node:path";
import { hostId, sameTarget, wslTarget } from "./paths.js";
import { wslExecutable } from "./transport.js";
class AgentTerminals extends SubprocessRuntime {
  get windows() {
    const service = this.ctx[Context.root].get("subprocess");
    if (!service) throw new Error("DSH \u672C\u673A\u8FDB\u7A0B\u670D\u52A1\u5C1A\u672A\u5C31\u7EEA\u3002");
    return service;
  }
  target() {
    const agent = scopeOf(this.ctx);
    if (!agent?.session) return;
    const directories = this.ctx.get("workingDirectory");
    const target = wslTarget(directories.get(agent.session));
    if (!target) return;
    const selected = directories.host(agent.session);
    if (selected?.id !== hostId(target.distro) || selected.cwd !== target.cwd) {
      throw new Error("WSL \u5DE5\u4F5C\u533A\u5C1A\u672A\u8FDE\u63A5\uFF0C\u65E0\u6CD5\u542F\u52A8\u7EC8\u7AEF\u3002");
    }
    return { ...target, sessionId: agent.id };
  }
  async terminalEnvironment(signal) {
    signal?.throwIfAborted();
    if (!this.target()) return this.windows.terminalEnvironment(signal);
    return { platform: "posix", defaultShell: "/bin/bash" };
  }
  async resolveExecutable(command, env, signal) {
    signal?.throwIfAborted();
    if (!this.target()) return this.windows.resolveExecutable(command, env, signal);
    if (command === "bash" || command === "/bin/bash") return "/bin/bash";
    throw new SubprocessExecutableNotFoundError("WSL \u5DE5\u4F5C\u533A\u7684\u4EA4\u4E92\u7EC8\u7AEF\u4EC5\u652F\u6301 Bash\u3002");
  }
  spawn(spec) {
    if (this.target()) throw new Error("WSL \u4F1A\u8BDD\u4E2D\u7684\u547D\u4EE4\u9700\u8981\u901A\u8FC7\u6267\u884C\u4E3B\u673A\u8FD0\u884C\u3002");
    return this.windows.spawn(spec);
  }
  async spawnTerminal(spec) {
    const target = this.target();
    const cwd = wslTarget(spec.cwd);
    if (!target && !cwd) return this.windows.spawnTerminal(spec);
    if (!target || !cwd || !sameTarget(target, cwd) || spec.env?.DSH_SESSION_ID !== target.sessionId || Object.keys(spec.env).length !== 1 || spec.argv.length !== 2 || spec.argv[0] !== "/bin/bash" || spec.argv[1] !== "-i") {
      throw new Error("\u4EC5\u652F\u6301\u5728\u5F53\u524D WSL \u5DE5\u4F5C\u533A\u6253\u5F00\u7528\u6237 Bash \u7EC8\u7AEF\u3002");
    }
    const exe = wslExecutable();
    return this.windows.spawnTerminal({
      ...spec,
      cwd: dirname(exe),
      shellActivity: false,
      argv: [exe, "--distribution", target.distro, "--cd", target.cwd, "--exec", "/bin/bash", "-il"]
    });
  }
}
function bindTerminals(ctx) {
  if (ctx[Context.isolate].subprocess !== ctx[Context.root][Context.isolate].subprocess) {
    new AgentTerminals(ctx);
  }
}
export {
  bindTerminals
};
