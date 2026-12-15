import { createHash } from 'node:crypto'
import { BOOTSTRAP_RELEASES } from '@deepseek-ai/dsh-exec-host/bootstrap-releases'

const [node, ripgrep] = BOOTSTRAP_RELEASES
export const runtimeVersions = [node.version, ripgrep.version]
export type Progress = (message: string) => void
type Run = (args: string[], input?: Buffer) => Promise<string>

interface Asset {
  tool: 'node' | 'rg'
  label: string
  urls: string[]
  member: string
  sha256?: string
  integrity?: string
  executableSha256?: string
}

export function nodeAsset(target: string): Asset {
  const build = node.builds.find(item => item.target === target)
  if (build?.artifact.format !== 'tar.gz' || !target.startsWith('linux-')) {
    throw new Error(`暂不支持为 ${target} 自动准备 Node.js，请使用带有兼容 Linux Node.js 的发行版。`)
  }
  const directory = `node-v${node.version}-${target}`
  const path = `/v${node.version}/${directory}.tar.gz`
  return {
    tool: 'node', label: 'Node.js', member: directory + '/' + build.artifact.member,
    urls: ['https://nodejs.org/dist' + path, 'https://npmmirror.com/mirrors/node' + path],
    sha256: build.artifact.sha256,
  }
}

export function searchAsset(target: string): Asset | undefined {
  const artifact = ripgrep.builds.find(item => item.target === target.replace(/-musl$/, ''))?.artifact
  if (!artifact) return
  const path = `/${artifact.package}/-/${artifact.package.split('/').at(-1)}-${ripgrep.version}.tgz`
  return {
    tool: 'rg', label: 'ripgrep', member: artifact.member,
    urls: ['https://registry.npmjs.org' + path, 'https://registry.npmmirror.com' + path],
    integrity: artifact.integrity, executableSha256: artifact.executableSha256,
  }
}

async function request(url: string, signal: AbortSignal, get: typeof fetch) {
  let endpoint = new URL(url)
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) throw new Error('下载地址无效')
    const response = await get(endpoint.href, { signal, credentials: 'omit', redirect: 'manual' })
    if (![301, 302, 303, 307, 308].includes(response.status)) return response
    await response.body?.cancel()
    const next = response.headers.get('location')
    if (!next) throw new Error('下载地址无效')
    endpoint = new URL(next, endpoint)
  }
  throw new Error('下载重定向次数过多')
}

// Download on the desktop. The distro needs no curl, npm, DNS or proxy configuration.
async function download(asset: Asset, url: string, signal: AbortSignal, report: Progress, get: typeof fetch) {
  const limit = (asset.tool === 'node' ? 128 : 16) * 1024 * 1024
  const idle = new AbortController()
  const stop = AbortSignal.any([signal, idle.signal, AbortSignal.timeout(asset.tool === 'node' ? 100_000 : 15_000)])
  let timer: NodeJS.Timeout | undefined
  function reset() {
    clearTimeout(timer)
    timer = setTimeout(() => idle.abort(new Error('下载超时')), 15_000).unref()
  }
  try {
    reset()
    const response = await request(url, stop, get)
    const size = Number(response.headers.get('content-length'))
    if (!response.ok || !response.body || size > limit) {
      await response.body?.cancel()
      throw new Error(!response.ok ? 'HTTP ' + response.status : '文件大小异常')
    }
    const chunks: Uint8Array[] = []
    let received = 0
    let shown = -1
    for await (const chunk of response.body) {
      stop.throwIfAborted()
      received += chunk.length
      if (received > limit) throw new Error('下载超过大小限制')
      chunks.push(chunk)
      reset()
      const mb = Math.floor(received / 1048576)
      if (mb !== shown) {
        shown = mb
        report(`正在下载 ${asset.label} · ${mb}${size > 0 ? ' / ' + Math.ceil(size / 1048576) : ''} MB`)
      }
    }
    stop.throwIfAborted()
    const bytes = Buffer.concat(chunks)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const matches = asset.tool === 'node' ? sha256 === asset.sha256
      : 'sha512-' + createHash('sha512').update(bytes).digest('base64') === asset.integrity
    if (!matches) throw new Error('文件校验失败')
    return { bytes, sha256 }
  } finally {
    clearTimeout(timer)
  }
}

export async function installAsset(asset: Asset, run: Run, signal: AbortSignal, report: Progress, get = fetch) {
  const failures: string[] = []
  for (const url of asset.urls) {
    signal.throwIfAborted()
    report(`正在下载 ${asset.label}…`)
    let archive
    try {
      archive = await download(asset, url, signal, report, get)
    } catch (error) {
      signal.throwIfAborted()
      failures.push(new URL(url).hostname + ' (' + (error instanceof Error ? error.message : '下载失败') + ')')
      continue
    }
    signal.throwIfAborted()
    report(`正在为当前发行版安装 ${asset.label}…`)
    await run(['install', asset.tool, archive.sha256, asset.member, asset.executableSha256 ?? '-'], archive.bytes)
    return
  }
  throw new Error(`无法下载 ${asset.label}，请检查 Windows 网络后重试。${failures.join('、')}`)
}

export async function prepareRuntime(run: Run, signal: AbortSignal, report: Progress, get = fetch) {
  report('正在检查 WSL 运行环境…')
  const [target, ...tools] = (await run(['probe'])).trim().split(/\s+/)
  if (!target || !/^linux-(x64|arm64|unknown)(-musl)?$/.test(target)) throw new Error('无法识别 WSL 发行版架构。')
  if (!tools.includes('node')) await installAsset(nodeAsset(target), run, signal, report, get)
  if (!tools.includes('rg')) {
    const asset = searchAsset(target)
    if (asset) {
      try {
        await installAsset(asset, run, signal, report, get)
      } catch (error) {
        // Search is optional. An offline user can still run commands, read files and use skills.
        signal.throwIfAborted()
        return error instanceof Error ? error.message : '无法准备 ripgrep。'
      }
    }
  }
}
