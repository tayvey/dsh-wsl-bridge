import { AsyncLocalStorage } from "node:async_hooks";
import ExecHostRegistry, {
} from "@deepseek-ai/dsh-exec-host";
import { fileOperation } from "@deepseek-ai/dsh-util-file-operations";
import { z } from "zod";
async function commitChange({ path, version, crlf, start, tail, middle }, host) {
  const target = await host.files.resolve(path);
  if (host.files.processPath(target) !== path) throw Object.assign(new Error("\u6587\u4EF6\u8DEF\u5F84\u5DF2\u53D8\u5316\u3002"), { code: "FS_STALE_VERSION" });
  const raw = await host.files.readText(target, host.signal);
  const before = raw.replace(/\r\n/g, "\n");
  const after = before.slice(0, start) + middle + before.slice(before.length - tail);
  const data = Buffer.from(crlf ? after.replace(/\r?\n/g, "\r\n") : after);
  const result = await host.files.writeBytes(target, data, { kind: "replaceIfVersion", version }, host.signal);
  return { version: result.version };
}
async function compactEdit({ path, edit, expected }, host) {
  const target = await host.files.resolve(path);
  if (host.files.processPath(target) !== path) throw Object.assign(new Error("\u6587\u4EF6\u8DEF\u5F84\u5DF2\u53D8\u5316\u3002"), { code: "FS_STALE_VERSION" });
  const intent = expected === void 0 ? void 0 : { version: expected };
  const { before, after, version } = await host.files.editText(target, edit, intent, host.signal);
  const needle = edit.oldString.replaceAll("\r\n", "\n");
  const start = before.indexOf(needle);
  const end = (edit.replaceAll ? before.lastIndexOf(needle) : start) + needle.length;
  const tail = before.length - end;
  if (start < 0 || start + tail > after.length || !after.startsWith(before.slice(0, start)) || !after.endsWith(before.slice(end))) {
    return { version, before, start: 0, tail: 0, middle: after };
  }
  return { version, before, start, tail, middle: after.slice(start, after.length - tail) };
}
function replacement(before, after) {
  if (after.length < 4096) return;
  let start = 0, tail = 0;
  const length = Math.min(before.length, after.length);
  while (start < length && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  while (start + tail < length && before.charCodeAt(before.length - tail - 1) === after.charCodeAt(after.length - tail - 1)) tail++;
  if (start + tail > after.length / 2) return { start, tail, middle: after.slice(start, after.length - tail) };
}
class WslExecHosts extends ExecHostRegistry {
  optimize;
  constructor(ctx, config) {
    super(ctx, config);
    this.optimize = fileRunners(ctx, super.define.bind(this));
  }
  define(fn, options) {
    const run = super.define(fn, options);
    if (fn !== fileOperation || options.handlers) return run;
    return this.optimize(run);
  }
}
function fileRunners(ctx, define) {
  const calls = new AsyncLocalStorage();
  ctx.on("tools/execute", (exec, next) => {
    if (exec.name !== "apply_patch" || !exec.host?.id.startsWith("wsl2:")) return next();
    return calls.run({ host: exec.host.id, snapshots: /* @__PURE__ */ new Map(), bytes: 0 }, next);
  });
  const load = define(fileOperation, { result: z.object({
    content: z.string(),
    crlf: z.boolean(),
    version: z.string()
  }) });
  const commit = define(commitChange, { result: z.object({ version: z.string() }) });
  const edit = define(compactEdit, { result: z.object({
    version: z.string(),
    before: z.string(),
    start: z.number(),
    tail: z.number(),
    middle: z.string()
  }) });
  function optimize(run) {
    return async (handle, request, options) => {
      if (!handle.startsWith("wsl2:")) return run(handle, request, options);
      if (request.op === "edit") {
        const { before, version, start, tail, middle } = await edit(handle, request, options);
        return { before, version, after: before.slice(0, start) + middle + before.slice(before.length - tail) };
      }
      const call = calls.getStore();
      if (!call || call.host !== handle) return run(handle, request, options);
      if (request.op === "read") {
        const basis = await load(handle, { ...request, op: "load", verb: "patch", expected: void 0 }, options);
        if (basis.content.includes("\r\n")) return run(handle, request, options);
        call.bytes += 2 * basis.content.length;
        if (call.bytes <= 16 * 1024 * 1024) call.snapshots.set(request.path, basis);
        return basis.content;
      }
      if (request.op === "stat") {
        const result = await run(handle, request, options);
        if (call.snapshots.get(request.path)?.version !== result?.version) call.snapshots.delete(request.path);
        return result;
      }
      if (request.op === "load" && request.verb === "patch" && !request.destination) {
        const basis = call.snapshots.get(request.path);
        call.snapshots.delete(request.path);
        const loaded = basis && (request.expected === void 0 || request.expected === basis.version) ? basis : await load(handle, request, options);
        call.current = { path: request.path, ...loaded };
        return loaded;
      }
      if (request.op === "store" && request.verb === "patch") {
        const basis = call.current;
        call.current = void 0;
        if (basis && basis.path === request.path && basis.version === request.version && basis.crlf === request.crlf) {
          const delta = replacement(basis.content, request.content);
          if (delta) return commit(handle, { path: request.path, version: basis.version, crlf: basis.crlf, ...delta }, options);
        }
      }
      return run(handle, request, options);
    };
  }
  return optimize;
}
export {
  WslExecHosts
};
