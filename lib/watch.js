import { z } from "zod";
async function follow(_, host) {
  const watching = /* @__PURE__ */ new Map();
  async function listen({ id, path }, control) {
    const signal = AbortSignal.any([host.signal, control.signal]);
    let timer;
    try {
      const directory = (await host.files.stat(await host.files.resolve(path), signal))?.type === "directory";
      const root = directory ? path : host.path.dirname(path);
      const name = host.path.basename(path);
      const events = host.fs.watch(root, { signal });
      const send = async () => {
        for await (const event of events) {
          if (!directory && event.filename !== null && event.filename !== name) continue;
          if (!timer) timer = setTimeout(() => {
            timer = void 0;
            if (!signal.aborted) void host.origin.notify({ id, kind: "change" }).catch(() => control.abort());
          }, 30);
        }
      };
      const pending = send();
      await Promise.all([pending, host.origin.notify({ id, kind: "ready" })]);
    } catch (error) {
      if (!signal.aborted) await host.origin.notify({ id, kind: "error", message: String(error) });
    } finally {
      clearTimeout(timer);
      control.abort();
    }
  }
  try {
    while (!host.signal.aborted) {
      const items = await host.origin.next();
      if (!items.length) break;
      const ids = new Set(items.map((item) => item.id));
      for (const [id, control] of watching) {
        if (ids.has(id)) continue;
        control.abort();
        watching.delete(id);
      }
      for (const item of items) {
        if (watching.has(item.id)) continue;
        const control = new AbortController();
        watching.set(item.id, control);
        void listen(item, control).catch(() => control.abort());
      }
    }
  } finally {
    for (const control of watching.values()) control.abort();
  }
}
function workspaceWatches(ctx) {
  const groups = /* @__PURE__ */ new Map();
  function group(handle) {
    const listeners = /* @__PURE__ */ new Map();
    let update = Promise.withResolvers();
    const handlers = {
      async next() {
        await update.promise;
        update = Promise.withResolvers();
        return [...listeners.values()].map(({ id, path }) => ({ id, path }));
      },
      notify({ id, kind, message }) {
        const listener = listeners.get(id);
        if (!listener) return;
        if (kind === "ready") listener.ready.resolve();
        else if (kind === "change") listener.changed();
        else {
          const error = new Error(message);
          listener.ready.reject(error);
          listener.changed(error);
        }
      }
    };
    const run = ctx.execHosts.define(follow, { handlers, result: z.void() });
    const done = run(handle, null, {
      signal: new AbortController().signal,
      sandbox: { mode: "read-only", workspaceRoot: "/" }
    }).catch((error) => {
      if (groups.get(handle)?.listeners === listeners) groups.delete(handle);
      update.resolve();
      for (const listener of listeners.values()) {
        listener.ready.reject(error);
        listener.changed(error);
      }
    });
    return { listeners, done, send: () => update.resolve() };
  }
  let serial = 0;
  return async (handle, path, changed, signal) => {
    signal.throwIfAborted();
    const current = groups.get(handle) ?? group(handle);
    groups.set(handle, current);
    const id = ++serial;
    const ready = Promise.withResolvers();
    current.listeners.set(id, { id, path, ready, changed });
    current.send();
    const abort = () => {
      ready.reject(signal.reason);
      void close();
    };
    const close = async () => {
      signal.removeEventListener("abort", abort);
      if (!current.listeners.delete(id)) return;
      current.send();
      if (!current.listeners.size) {
        if (groups.get(handle) === current) groups.delete(handle);
        await current.done;
      }
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      await ready.promise;
      signal.throwIfAborted();
      return close;
    } catch (error) {
      await close();
      throw error;
    }
  };
}
export {
  workspaceWatches
};
