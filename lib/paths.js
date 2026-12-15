import { posix } from "node:path";
function decodeWsl(bytes) {
  const wide = bytes.includes(0) || bytes.subarray(0, 2).equals(Buffer.from([255, 254]));
  return bytes.toString(wide ? "utf16le" : "utf8").replace(/^\uFEFF/, "");
}
function validDistro(name) {
  return !!name && name === name.trim() && !/^[.-]$|^-|[\\/:*?"<>|\x00-\x1f]/u.test(name) && name !== "..";
}
function parseDistributions(output) {
  const names = /* @__PURE__ */ new Set();
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s*\*?\s*(.+?)\s{2,}\S.*?\s+2\s*$/u);
    if (match && validDistro(match[1])) names.add(match[1]);
  }
  return [...names];
}
function hostId(distro) {
  return "wsl2:" + distro.toLowerCase();
}
function checkLinuxPath(value) {
  if (!value.startsWith("/") || /[\\:*?"<>|\x00-\x1f]/u.test(value)) {
    throw new Error("\u8BF7\u586B\u5199\u53EF\u901A\u8FC7 Windows \u8BBF\u95EE\u7684 Linux \u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4F8B\u5982 /home/me/project\u3002");
  }
  return value;
}
function linuxPath(value) {
  return posix.normalize(checkLinuxPath(value)).replace(/\/$/u, "") || "/";
}
function uncPath({ distro, cwd }) {
  if (!validDistro(distro)) throw new Error("\u53D1\u884C\u7248\u540D\u79F0\u65E0\u6548\u3002");
  return "\\\\wsl.localhost\\" + distro + linuxPath(cwd).replaceAll("/", "\\");
}
function wslTarget(path) {
  const normalized = path.replaceAll("/", "\\").replace(/^\\\\\?\\UNC\\/iu, "\\\\");
  const found = normalized.match(/^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)(\\.*)?$/iu);
  if (!found) return void 0;
  const distro = found[1];
  if (!validDistro(distro)) throw new Error("\u5DE5\u4F5C\u533A\u7684 WSL \u53D1\u884C\u7248\u540D\u79F0\u65E0\u6548\u3002");
  return { distro, cwd: linuxPath((found[2] ?? "\\").replaceAll("\\", "/")) };
}
function sameTarget(a, b) {
  return hostId(a.distro) === hostId(b.distro) && a.cwd === b.cwd;
}
export {
  checkLinuxPath,
  decodeWsl,
  hostId,
  linuxPath,
  parseDistributions,
  sameTarget,
  uncPath,
  wslTarget
};
