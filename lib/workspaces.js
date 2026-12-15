import { posix } from "node:path";
import { z } from "zod";
import { checkLinuxPath, hostId, linuxPath, sameTarget, uncPath, wslTarget } from "./paths.js";
import { listDistributions, wslTransport } from "./transport.js";
const listing = z.object({
  path: z.string(),
  folders: z.array(z.string()),
  truncated: z.boolean(),
  ripgrep: z.boolean()
});
async function inspectDirectory({ path, browse }, host) {
  const canonical = await host.fs.realpath(path);
  if (!(await host.fs.stat(canonical)).isDirectory()) throw new Error("\u8BF7\u9009\u62E9\u6587\u4EF6\u5939\u3002");
  const folders = browse ? (await host.fs.readdir(canonical, { withFileTypes: true })).filter((item) => item.isDirectory() && !item.name.startsWith(".")).map((item) => item.name).sort() : [];
  return { path: canonical, folders: folders.slice(0, 500), truncated: folders.length > 500, ripgrep: !!host.ripgrep };
}
class Workspaces {
  constructor(ctx, discover = listDistributions, transport = wslTransport) {
    this.ctx = ctx;
    this.discover = discover;
    this.transport = transport;
    this.inspect = ctx.execHosts.define(inspectDirectory, { result: listing });
  }
  ctx;
  discover;
  transport;
  registrations = /* @__PURE__ */ new Map();
  connections = /* @__PURE__ */ new Map();
  inspect;
  lifetime = new AbortController();
  pending = /* @__PURE__ */ new Map();
  dispose() {
    this.lifetime.abort();
    for (const dispose of this.registrations.values()) dispose();
    this.registrations.clear();
    this.connections.clear();
  }
  async migrateTitles() {
    for (const workspace of this.ctx.workspaceRegistry.list()) {
      if (this.lifetime.signal.aborted) return;
      try {
        const target = wslTarget(workspace.path);
        if (!target) continue;
        const title = posix.basename(target.cwd) || "/";
        if (workspace.title === `${title} \xB7 WSL ${target.distro}`) await workspace.setTitle(title);
      } catch (error) {
        this.ctx.logger.warn("\u65E0\u6CD5\u66F4\u65B0 WSL \u5DE5\u4F5C\u533A\u540D\u79F0 %s", String(error));
      }
    }
  }
  status(distro) {
    return this.connections.get(hostId(distro)) ?? {};
  }
  async list(signal) {
    const control = signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal;
    const names = await this.discover(control);
    control.throwIfAborted();
    return names;
  }
  async register(distro, signal) {
    const id = hostId(distro);
    const hosts = this.ctx.execHosts;
    if (!this.registrations.has(id)) {
      const installed = (await this.list(signal)).find((name) => hostId(name) === id);
      if (!installed) throw new Error(`\u672A\u627E\u5230 WSL 2 \u53D1\u884C\u7248 \u201C${distro}\u201D\uFF0C\u8BF7\u68C0\u67E5 wsl.exe -l -v\u3002`);
      if (!this.registrations.has(id)) {
        const transport = this.transport(installed, void 0, (state) => {
          if (!this.lifetime.signal.aborted) this.connections.set(id, state);
        });
        const remove = hosts.register({ handle: hosts.handle(id), displayName: "WSL 2 \xB7 " + installed }, transport);
        this.registrations.set(id, remove);
      }
    }
    return hosts.handle(id);
  }
  async directory(distro, requested, browse, signal) {
    const handle = await this.register(distro, signal);
    const caps = await this.ctx.execHosts.capabilities(handle, { signal });
    if (caps.platform !== "linux") throw new Error("WSL \u6267\u884C\u8FDB\u7A0B\u6CA1\u6709\u8FD0\u884C\u5728 Linux \u4E2D\u3002");
    const path = requested === "~" ? caps.home : requested.startsWith("~/") ? caps.home + requested.slice(1) : requested;
    const result = await this.inspect(handle, { path: checkLinuxPath(path), browse }, {
      signal,
      sandbox: { mode: "read-only", workspaceRoot: caps.home }
    });
    const warning = result.ripgrep ? void 0 : this.status(distro).warning ?? "\u6B64\u53D1\u884C\u7248\u7F3A\u5C11\u53EF\u7528\u7684 ripgrep\u3002";
    return { ...result, path: linuxPath(result.path), home: caps.home, sandbox: caps.sandbox.enforcement === "full", warning };
  }
  async selection(distro, path, signal) {
    const { path: cwd, warning } = await this.directory(distro, path, false, signal);
    signal.throwIfAborted();
    this.lifetime.signal.throwIfAborted();
    const target = { distro, cwd };
    const existing = this.ctx.workspaceRegistry.list().find((workspace) => {
      const candidate = wslTarget(workspace.path);
      return candidate && sameTarget(candidate, target);
    });
    return { cwd, path: existing?.path ?? uncPath(target), existing, warning };
  }
  // Native directory flows own workspace creation and session selection.
  async pick(distro, requested, signal) {
    const { path, warning } = await this.selection(distro, requested, signal);
    return { path, warning };
  }
  // Keep the original add endpoint for clients loaded before an upgrade.
  async add(distro, path, signal) {
    const { path: picked, cwd, existing, warning } = await this.selection(distro, path, signal);
    if (existing) return { created: false, title: existing.title, path: picked, warning };
    const key = hostId(distro) + "/" + cwd;
    const inflight = this.pending.get(key);
    if (inflight) return { ...await inflight, created: false };
    const operation = this.create(picked, cwd).then((result) => warning ? { ...result, warning } : result);
    this.pending.set(key, operation);
    try {
      return await operation;
    } finally {
      this.pending.delete(key);
    }
  }
  async create(path, cwd) {
    const registry = this.ctx.workspaceRegistry;
    const existing = await registry.resolveByPath(path);
    this.lifetime.signal.throwIfAborted();
    const workspace = existing ?? await registry.create(path, posix.basename(cwd) || "/");
    return { created: !existing, title: workspace.title, path: workspace.path };
  }
}
export {
  Workspaces,
  inspectDirectory
};
