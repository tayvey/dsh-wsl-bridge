import { Context } from "@deepseek-ai/cordis";
import { posix } from "node:path";
import { z } from "zod";
import { uncPath, wslTarget } from "./paths.js";
import { workspaceWatches } from "./watch.js";
function location(path, cwd) {
  const base = cwd && wslTarget(cwd);
  const direct = wslTarget(path);
  if (direct) return { distro: direct.distro, path: direct.cwd, cwd: "/" };
  if (!base || /^[a-z]:|^[\\/]{2}/iu.test(path)) return;
  return { distro: base.distro, path: path.replaceAll("\\", "/"), cwd: base.cwd };
}
const info = z.object({
  type: z.enum(["file", "directory", "other"]),
  version: z.string(),
  size: z.number().optional()
});
const entry = z.object({ name: z.string(), type: z.enum(["file", "directory", "other"]), size: z.number().optional() });
async function children({ path, limit }, host) {
  const names = (await host.fs.readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit + 1);
  const entries = [];
  for (let i = 0; i < names.length; i += 32) {
    host.signal.throwIfAborted();
    entries.push(...await Promise.all(names.slice(i, i + 32).map(async (item) => {
      if (item.isDirectory()) return { name: item.name, type: "directory" };
      if (item.isFile() || item.isSymbolicLink()) {
        try {
          const stat = await host.fs.stat(host.path.join(path, item.name));
          if (stat.isFile()) return { name: item.name, type: "file", size: stat.size };
          if (stat.isDirectory()) return { name: item.name, type: "directory" };
        } catch (error) {
          if (!["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code ?? "")) throw error;
        }
      }
      return { name: item.name, type: "other" };
    })));
  }
  return entries;
}
async function windowBytes({ path, offset, length }, host) {
  const file = await host.fs.open(path, "r");
  try {
    const stats = await file.stat({ bigint: true });
    if (!stats.isFile()) throw new Error("\u53EA\u80FD\u9884\u89C8\u666E\u901A\u6587\u4EF6\u3002");
    const size = Number(stats.size);
    const version = [stats.dev, stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs].join(":");
    const bytes = Buffer.alloc(Math.max(0, Math.min(length, size - offset)));
    let filled = 0;
    while (filled < bytes.length) {
      host.signal.throwIfAborted();
      const read = await file.read(bytes, filled, bytes.length - filled, offset + filled);
      if (!read.bytesRead) break;
      filled += read.bytesRead;
    }
    return { data: bytes.subarray(0, filled), version, eof: filled < length || offset + filled >= size };
  } finally {
    await file.close();
  }
}
function previewFiles(ctx, workspaces, local) {
  const hosts = ctx.execHosts;
  const watch = workspaceWatches(ctx);
  const resolve = hosts.define(async ({ path, cwd }, host) => {
    const target = await host.files.resolve(path, { cwd });
    return { display: target.displayPath, real: host.files.processPath(target) };
  }, { result: z.object({ display: z.string(), real: z.string() }) });
  const lstat = hosts.define(
    async ({ path, cwd }, host) => await host.files.lstat(path, { cwd }),
    { result: info.extend({ type: z.enum(["file", "directory", "other", "symlink"]) }).optional() }
  );
  const stat = hosts.define(
    async (path, host) => host.files.stat(await host.files.resolve(path)),
    { result: info.optional() }
  );
  const list = hosts.define(children, { result: z.array(entry) });
  const bytes = hosts.define(windowBytes, { result: z.object({
    data: z.instanceof(Uint8Array),
    version: z.string(),
    eof: z.boolean()
  }) });
  const whole = hosts.define(async ({ path, limit }, host) => host.files.readBytes(await host.files.resolve(path), host.signal, limit), { result: z.instanceof(Uint8Array) });
  const remote = /* @__PURE__ */ new WeakMap();
  const options = (signal) => ({
    signal: signal ?? new AbortController().signal,
    sandbox: { mode: "read-only", workspaceRoot: "/" }
  });
  function targetOf(handle, distro, real, display) {
    const target = {
      targetKey: handle + "\0" + real,
      displayPath: "\\\\wsl.localhost\\" + distro + display.replaceAll("/", "\\")
    };
    remote.set(target, { handle, distro, real });
    return target;
  }
  async function* text(file, signal) {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const length = 128 * 1024;
    let initial;
    for (let offset = 0; ; offset += length) {
      const { data, version, eof } = await bytes(file.handle, { path: file.real, offset, length }, options(signal));
      initial ??= version;
      if (initial !== version) throw Object.assign(new Error("\u6587\u4EF6\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u9884\u89C8\u3002"), { code: "FS_STALE_VERSION" });
      try {
        if (!offset && data.subarray(0, 8192).includes(0)) throw new Error("\u5305\u542B\u4E8C\u8FDB\u5236\u5185\u5BB9\u3002");
        yield decoder.decode(data, { stream: !eof });
      } catch (cause) {
        throw Object.assign(new Error("\u6587\u4EF6\u4E0D\u662F UTF-8 \u6587\u672C\u3002", { cause }), { code: "FS_NOT_TEXT" });
      }
      if (eof) return;
    }
  }
  return {
    async resolve(path, opts) {
      const loc = location(path, opts?.cwd);
      if (!loc) return local.resolve(path, opts);
      const handle = await workspaces.register(loc.distro, opts?.signal);
      const { display, real } = await resolve(handle, loc, options(opts?.signal));
      return targetOf(handle, loc.distro, real, display);
    },
    async lstat(path, opts, signal) {
      const loc = location(path, opts?.cwd);
      if (!loc) return local.lstat(path, opts, signal);
      const value = await lstat(await workspaces.register(loc.distro, signal), loc, options(signal));
      return value && { ...value, version: value.version };
    },
    async stat(target, signal) {
      const file = remote.get(target);
      if (!file) return local.stat(target, signal);
      const value = await stat(file.handle, file.real, options(signal));
      return value && { ...value, version: value.version };
    },
    contains(parent, child) {
      const root = remote.get(parent), file = remote.get(child);
      if (!root && !file) return local.contains(parent, child);
      return !!root && !!file && root.handle === file.handle && (file.real === root.real || file.real.startsWith(root.real === "/" ? "/" : root.real + "/"));
    },
    fileUrl(target) {
      const file = remote.get(target);
      return file ? "file://" + file.real.split("/").map(encodeURIComponent).join("/") : local.fileUrl(target);
    },
    processPath(target) {
      const file = remote.get(target);
      return file ? uncPath({ distro: file.distro, cwd: file.real }) : local.processPath(target);
    },
    processPathFromHostPath: (path) => local.processPathFromHostPath(path),
    async listDir(target, signal) {
      const file = remote.get(target);
      if (!file) return local.listDir(target, signal);
      const service = ctx[Context.root].get("workspaceFiles");
      const limit = service?.config?.maxEntries ?? 2e3;
      const entries = await list(file.handle, { path: file.real, limit }, options(signal));
      return entries.map((item) => {
        const path = posix.join(file.real, item.name);
        return { ...item, target: targetOf(file.handle, file.distro, path, path) };
      });
    },
    async streamText(target, signal) {
      const file = remote.get(target);
      return file ? text(file, signal) : local.streamText(target, signal);
    },
    async readBytes(target, signal, maxBytes) {
      const file = remote.get(target);
      if (!file) return local.readBytes(target, signal, maxBytes);
      try {
        return await whole(file.handle, { path: file.real, limit: maxBytes }, options(signal));
      } catch (error) {
        const code = error.remote?.code;
        if (code === "FS_TOO_LARGE") throw Object.assign(new Error("\u6587\u4EF6\u8D85\u8FC7\u9884\u89C8\u4E0A\u9650\u3002"), { code });
        throw error;
      }
    },
    async readByteRange(target, range, signal) {
      const file = remote.get(target);
      if (!file) return local.readByteRange(target, range, signal);
      return (await bytes(file.handle, { path: file.real, ...range }, options(signal))).data;
    },
    async watch(target, changed, signal) {
      const file = remote.get(target);
      return file ? watch(file.handle, file.real, changed, signal) : local.watch(target, changed, signal);
    }
  };
}
function bindPreviews(ctx, workspaces) {
  const root = ctx[Context.root];
  if (ctx[Context.isolate].fs === root[Context.isolate].fs) return;
  const local = root.get("fs");
  if (!local) throw new Error("DSH \u672C\u673A\u6587\u4EF6\u670D\u52A1\u5C1A\u672A\u5C31\u7EEA\u3002");
  ctx.provide("fs", previewFiles(ctx, workspaces, local));
}
export {
  bindPreviews,
  previewFiles
};
