# A login profile must not consume the archive or protocol stream on fd 4.
# Only the probe and the daemon write to the original stdout (fd 3).
set -eu
exec 0<&4 4<&-
cd "$HOME"
size=$1
node_version=$2
rg_version=$3
mode=$4

fail() { printf '%s\n' "$1" >&2; exit 1; }
hash_file() {
  local sum
  sum=$(sha256sum < "$1") || return 1
  printf '%s' "${sum%% *}"
}

case $(uname -m) in
  x86_64|amd64) arch=x64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) arch=unknown ;;
esac
target=linux-$arch
if [[ $(LC_ALL=C ldd --version 2>&1 || true) == *musl* ]] || compgen -G '/lib/ld-musl-*.so.1' >/dev/null; then
  target=$target-musl
fi
cache=$HOME/.cache/dsh-wsl-bridge
private_node=$cache/node-$node_version-$target
private_rg=$cache/rg-$rg_version-linux-$arch

# Only extract the one executable from the release verified on Windows. Check
# the stream again inside WSL, then publish by rename on the same filesystem.
if [[ $mode == install ]]; then
  umask 077
  case $5 in
    node) destination=$private_node ;;
    rg) destination=$private_rg ;;
    *) fail '未知的运行组件。' ;;
  esac
  [[ $HOME == /* && ! -L $cache ]] || fail '请检查 WSL 用户主目录和运行环境缓存目录。'
  mkdir -p -- "$cache" || fail '无法创建 WSL 运行环境缓存，请检查主目录写入权限。'
  work=$(mktemp -d "$cache/.install.XXXXXXXX")
  trap 'rm -f -- "$work/archive" "$work/tool" "$work/checksum"; rmdir -- "$work"' EXIT
  trap 'exit 1' HUP INT TERM
  cat > "$work/archive"
  [[ $(hash_file "$work/archive") == "$6" ]] || fail '运行组件传输校验失败，请重试。'
  tar -xzOf "$work/archive" "$7" > "$work/tool" || fail '无法解压运行组件，请检查 WSL 中的 tar、gzip 和可用空间。'
  hash_file "$work/tool" > "$work/checksum"
  chmod 700 "$work/tool"
  if [[ $5 == node ]]; then
    [[ $("$work/tool" -p 'process.platform+"/"+process.arch+"/"+process.versions.node' </dev/null) == "linux/$arch/$node_version" ]] ||
      fail '无法运行下载的 Node.js，请检查发行版的系统库和主目录执行权限。'
  else
    [[ $(<"$work/checksum") == "$8" ]] || fail 'ripgrep 文件校验失败。'
    "$work/tool" --version </dev/null >/dev/null || fail '无法在此发行版运行 ripgrep。'
  fi
  mv -fT -- "$work/tool" "$destination"
  mv -fT -- "$work/checksum" "$destination.sha256"
  exit 0
fi

cached() {
  local path=$1 expected
  [[ ! -L $cache && -f $path && -x $path && ! -L $path && -f $path.sha256 && ! -L $path.sha256 ]] || return 1
  expected=$(<"$path.sha256")
  [[ $expected =~ ^[a-f0-9]{64}$ && $(hash_file "$path") == "$expected" ]]
}
compatible() {
  [[ $1 == /* ]] && "$1" -e 'const [major, minor, patch] = process.versions.node.split(".").map(Number)
    const ok = (major === 24 && (minor > 22 || minor === 22 && patch >= 3)) ||
      (major === 26 && (minor > 13 || minor === 13 && patch >= 1)) || major > 26
    if (!ok || process.platform !== "linux") process.exit(1)' </dev/null >/dev/null 2>&1
}
node_bin=$(type -P node || true)
if ! compatible "$node_bin"; then
  node_bin=
  if cached "$private_node" && compatible "$private_node"; then node_bin=$private_node; fi
fi
rg=
for candidate in "$(type -P rg || true)" "$HOME/.local/bin/rg" "$HOME/.cargo/bin/rg" "$HOME/.local/share/codex/desktop-cli/public/current/rg"; do
  if [[ $candidate == /* && -x $candidate ]] && "$candidate" --version </dev/null >/dev/null 2>&1; then
    rg=$candidate
    break
  fi
done
if [[ -z $rg ]] && cached "$private_rg"; then rg=$private_rg; fi

if [[ $mode == probe ]]; then
  printf '%s %s %s\n' "$target" "${node_bin:+node}" "${rg:+rg}" >&3
  exit 0
fi
[[ $mode == serve && -n $node_bin ]] || fail 'WSL 运行环境尚未就绪，请重新连接。'
# The private tools never enter the project's PATH. Preserve its normal umask.
dir=$(mktemp -d /tmp/dsh-wsl-bridge.XXXXXXXX)
trap 'rm -f -- "$dir/daemon.mjs"; rmdir -- "$dir"' EXIT
head -c "$size" > "$dir/daemon.mjs"
[[ $(wc -c < "$dir/daemon.mjs") -eq "$size" ]] || exit 1
args=(serve --stdio)
if [[ -n $rg ]]; then args+=(--ripgrep "$rg"); fi
"$node_bin" "$dir/daemon.mjs" "${args[@]}" >&3 3>&-
