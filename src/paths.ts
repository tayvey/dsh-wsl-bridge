import { posix } from 'node:path'

export type Target = { distro: string; cwd: string }

export function decodeWsl(bytes: Buffer): string {
  // Redirected wsl.exe output normally uses UTF-16LE. WSL_UTF8=1 changes it.
  const wide = bytes.includes(0) || bytes.subarray(0, 2).equals(Buffer.from([255, 254]))
  return bytes.toString(wide ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '')
}

function validDistro(name: string) {
  return !!name && name === name.trim() && !/^[.-]$|^-|[\\/:*?"<>|\x00-\x1f]/u.test(name) && name !== '..'
}

export function parseDistributions(output: string): string[] {
  const names = new Set<string>()
  for (const line of output.split(/\r?\n/)) {
    // Neither the column headers nor the state names are stable across languages.
    const match = line.match(/^\s*\*?\s*(.+?)\s{2,}\S.*?\s+2\s*$/u)
    if (match && validDistro(match[1]!)) names.add(match[1]!)
  }
  return [...names]
}

export function hostId(distro: string) {
  return 'wsl2:' + distro.toLowerCase()
}

export function checkLinuxPath(value: string) {
  if (!value.startsWith('/') || /[\\:*?"<>|\x00-\x1f]/u.test(value)) {
    throw new Error('请填写可通过 Windows 访问的 Linux 绝对路径，例如 /home/me/project。')
  }
  return value
}

export function linuxPath(value: string) {
  return posix.normalize(checkLinuxPath(value)).replace(/\/$/u, '') || '/'
}

export function uncPath({ distro, cwd }: Target) {
  if (!validDistro(distro)) throw new Error('发行版名称无效。')
  return '\\\\wsl.localhost\\' + distro + linuxPath(cwd).replaceAll('/', '\\')
}

export function wslTarget(path: string): Target | undefined {
  const normalized = path.replaceAll('/', '\\').replace(/^\\\\\?\\UNC\\/iu, '\\\\')
  const found = normalized.match(/^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)(\\.*)?$/iu)
  if (!found) return undefined
  const distro = found[1]!
  if (!validDistro(distro)) throw new Error('工作区的 WSL 发行版名称无效。')
  return { distro, cwd: linuxPath((found[2] ?? '\\').replaceAll('\\', '/')) }
}

export function sameTarget(a: Target, b: Target) {
  return hostId(a.distro) === hostId(b.distro) && a.cwd === b.cwd
}
