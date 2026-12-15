import { createHash } from "node:crypto";
import { BOOTSTRAP_RELEASES } from "@deepseek-ai/dsh-exec-host/bootstrap-releases";
const [node, ripgrep] = BOOTSTRAP_RELEASES;
const runtimeVersions = [node.version, ripgrep.version];
function nodeAsset(target) {
  const build = node.builds.find((item) => item.target === target);
  if (build?.artifact.format !== "tar.gz" || !target.startsWith("linux-")) {
    throw new Error(`\u6682\u4E0D\u652F\u6301\u4E3A ${target} \u81EA\u52A8\u51C6\u5907 Node.js\uFF0C\u8BF7\u4F7F\u7528\u5E26\u6709\u517C\u5BB9 Linux Node.js \u7684\u53D1\u884C\u7248\u3002`);
  }
  const directory = `node-v${node.version}-${target}`;
  const path = `/v${node.version}/${directory}.tar.gz`;
  return {
    tool: "node",
    label: "Node.js",
    member: directory + "/" + build.artifact.member,
    urls: ["https://nodejs.org/dist" + path, "https://npmmirror.com/mirrors/node" + path],
    sha256: build.artifact.sha256
  };
}
function searchAsset(target) {
  const artifact = ripgrep.builds.find((item) => item.target === target.replace(/-musl$/, ""))?.artifact;
  if (!artifact) return;
  const path = `/${artifact.package}/-/${artifact.package.split("/").at(-1)}-${ripgrep.version}.tgz`;
  return {
    tool: "rg",
    label: "ripgrep",
    member: artifact.member,
    urls: ["https://registry.npmjs.org" + path, "https://registry.npmmirror.com" + path],
    integrity: artifact.integrity,
    executableSha256: artifact.executableSha256
  };
}
async function request(url, signal, get) {
  let endpoint = new URL(url);
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) throw new Error("\u4E0B\u8F7D\u5730\u5740\u65E0\u6548");
    const response = await get(endpoint.href, { signal, credentials: "omit", redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    await response.body?.cancel();
    const next = response.headers.get("location");
    if (!next) throw new Error("\u4E0B\u8F7D\u5730\u5740\u65E0\u6548");
    endpoint = new URL(next, endpoint);
  }
  throw new Error("\u4E0B\u8F7D\u91CD\u5B9A\u5411\u6B21\u6570\u8FC7\u591A");
}
async function download(asset, url, signal, report, get) {
  const limit = (asset.tool === "node" ? 128 : 16) * 1024 * 1024;
  const idle = new AbortController();
  const stop = AbortSignal.any([signal, idle.signal, AbortSignal.timeout(asset.tool === "node" ? 1e5 : 15e3)]);
  let timer;
  function reset() {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new Error("\u4E0B\u8F7D\u8D85\u65F6")), 15e3).unref();
  }
  try {
    reset();
    const response = await request(url, stop, get);
    const size = Number(response.headers.get("content-length"));
    if (!response.ok || !response.body || size > limit) {
      await response.body?.cancel();
      throw new Error(!response.ok ? "HTTP " + response.status : "\u6587\u4EF6\u5927\u5C0F\u5F02\u5E38");
    }
    const chunks = [];
    let received = 0;
    let shown = -1;
    for await (const chunk of response.body) {
      stop.throwIfAborted();
      received += chunk.length;
      if (received > limit) throw new Error("\u4E0B\u8F7D\u8D85\u8FC7\u5927\u5C0F\u9650\u5236");
      chunks.push(chunk);
      reset();
      const mb = Math.floor(received / 1048576);
      if (mb !== shown) {
        shown = mb;
        report(`\u6B63\u5728\u4E0B\u8F7D ${asset.label} \xB7 ${mb}${size > 0 ? " / " + Math.ceil(size / 1048576) : ""} MB`);
      }
    }
    stop.throwIfAborted();
    const bytes = Buffer.concat(chunks);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const matches = asset.tool === "node" ? sha256 === asset.sha256 : "sha512-" + createHash("sha512").update(bytes).digest("base64") === asset.integrity;
    if (!matches) throw new Error("\u6587\u4EF6\u6821\u9A8C\u5931\u8D25");
    return { bytes, sha256 };
  } finally {
    clearTimeout(timer);
  }
}
async function installAsset(asset, run, signal, report, get = fetch) {
  const failures = [];
  for (const url of asset.urls) {
    signal.throwIfAborted();
    report(`\u6B63\u5728\u4E0B\u8F7D ${asset.label}\u2026`);
    let archive;
    try {
      archive = await download(asset, url, signal, report, get);
    } catch (error) {
      signal.throwIfAborted();
      failures.push(new URL(url).hostname + " (" + (error instanceof Error ? error.message : "\u4E0B\u8F7D\u5931\u8D25") + ")");
      continue;
    }
    signal.throwIfAborted();
    report(`\u6B63\u5728\u4E3A\u5F53\u524D\u53D1\u884C\u7248\u5B89\u88C5 ${asset.label}\u2026`);
    await run(["install", asset.tool, archive.sha256, asset.member, asset.executableSha256 ?? "-"], archive.bytes);
    return;
  }
  throw new Error(`\u65E0\u6CD5\u4E0B\u8F7D ${asset.label}\uFF0C\u8BF7\u68C0\u67E5 Windows \u7F51\u7EDC\u540E\u91CD\u8BD5\u3002${failures.join("\u3001")}`);
}
async function prepareRuntime(run, signal, report, get = fetch) {
  report("\u6B63\u5728\u68C0\u67E5 WSL \u8FD0\u884C\u73AF\u5883\u2026");
  const [target, ...tools] = (await run(["probe"])).trim().split(/\s+/);
  if (!target || !/^linux-(x64|arm64|unknown)(-musl)?$/.test(target)) throw new Error("\u65E0\u6CD5\u8BC6\u522B WSL \u53D1\u884C\u7248\u67B6\u6784\u3002");
  if (!tools.includes("node")) await installAsset(nodeAsset(target), run, signal, report, get);
  if (!tools.includes("rg")) {
    const asset = searchAsset(target);
    if (asset) {
      try {
        await installAsset(asset, run, signal, report, get);
      } catch (error) {
        signal.throwIfAborted();
        return error instanceof Error ? error.message : "\u65E0\u6CD5\u51C6\u5907 ripgrep\u3002";
      }
    }
  }
}
export {
  installAsset,
  nodeAsset,
  prepareRuntime,
  runtimeVersions,
  searchAsset
};
