const pluginId = "dsh-wsl-bridge";
const route = "/api/dsh-wsl-bridge/workspaces";
function matchWslPath(path) {
  const normalized = path.replaceAll("/", "\\").replace(/^\\\\\?\\UNC\\/iu, "\\\\");
  return normalized.match(/^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)(\\.*)?$/iu);
}
export {
  matchWslPath,
  pluginId,
  route
};
