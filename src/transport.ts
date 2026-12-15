import { execFile, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { ExecHostTransport } from '@deepseek-ai/dsh-exec-host'
import { prepareRuntime, runtimeVersions } from './bootstrap.js'
import { decodeWsl, parseDistributions } from './paths.js'
import type { ConnectionStatus } from './shared.js'

const run = promisify(execFile)

export function wslExecutable() {
  if (process.platform !== 'win32') throw new Error('请在运行于 Windows 的 DSH 宿主上使用此插件。')
  return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe')
}

export async function listDistributions(signal: AbortSignal, executable = wslExecutable()) {
  try {
    const { stdout } = await run(executable, ['--list', '--verbose'], {
      encoding: 'buffer', windowsHide: true, timeout: 15_000, signal,
    })
    return parseDistributions(decodeWsl(stdout))
  } catch (error) {
    signal.throwIfAborted()
    throw new Error('无法列出 WSL 2 发行版，请在 Windows 运行 wsl.exe -l -v 检查安装。', { cause: error })
  }
}

export function launchArgs(distro: string, script: string, size: number, ...params: string[]) {
  // Keep login profiles from consuming the payload or printing into the RPC stream.
  return ['--distribution', distro, '--cd', '~', '--exec', '/bin/sh', '-c',
    'script=$1; shift; exec /bin/bash -lc "$script" dsh-wsl-bridge "$@" 3>&1 4<&0 >&2 </dev/null',
    'dsh-wsl-bridge', script, String(size), ...params]
}

export function runSetup(executable: string, distro: string, script: string, signal: AbortSignal) {
  return (params: string[], input?: Buffer) => new Promise<string>((resolve, reject) => {
    signal.throwIfAborted()
    const args = launchArgs(distro, script, 0, ...runtimeVersions, ...params)
    const child = execFile(executable, args, { signal, windowsHide: true, timeout: 45_000, encoding: 'buffer' },
      (error, stdout, stderr) => {
        if (signal.aborted) return reject(signal.reason)
        if (error) {
          const detail = decodeWsl(stderr).trim().slice(-1024) || '请检查发行版能否启动 Bash 及主目录是否可写。'
          return reject(new Error(`WSL (${distro}) 准备失败。\n${detail}`, { cause: error }))
        }
        resolve(decodeWsl(stdout))
      })
    // A failing installer may close its pipe early. The exit handler has its diagnostic.
    child.stdin?.on('error', () => {}).end(input)
  })
}

export function wslTransport(distro: string, executable = wslExecutable(),
  status: (state: ConnectionStatus) => void = () => {}): ExecHostTransport {
  return {
    async open({ signal, killGraceMs }) {
      // The desktop app can store daemon.js inside app.asar. Read it in the host
      // and stream it into a fresh private directory in this specific distro.
      const [daemon, script] = await Promise.all([
        readFile(fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-exec-host/daemon.js')), { signal }),
        readFile(fileURLToPath(new URL('./launch.sh', import.meta.url)), { encoding: 'utf8', signal }),
      ])
      const launch = script.replaceAll('\r\n', '\n')
      let warning
      try {
        warning = await prepareRuntime(runSetup(executable, distro, launch, signal), signal, progress => status({ progress }))
      } finally {
        status({ warning })
      }
      signal.throwIfAborted()
      const child = spawn(executable, launchArgs(distro, launch, daemon.length, ...runtimeVersions, 'serve'), {
        windowsHide: true, stdio: 'pipe',
      })
      let diagnostic = ''
      child.stderr.on('data', (chunk: Buffer) => { diagnostic = (diagnostic + decodeWsl(chunk)).slice(-4096) })
      let failure: Error | undefined
      let timer: NodeJS.Timeout | undefined
      const ended = new Promise<Error>(resolve => {
        child.once('error', error => { failure = error })
        child.stdin.on('error', error => { failure ??= error })
        child.once('close', (code, reason) => {
          clearTimeout(timer)
          resolve(new Error(`WSL (${distro}) 启动或连接失败 (${reason ?? code}) ${diagnostic.trim() || failure?.message || ''}`))
        })
      })
      function close() {
        if (timer || child.exitCode !== null || child.signalCode !== null) return
        child.stdin.end()
        timer = setTimeout(() => child.kill(), killGraceMs + 2000)
        timer.unref()
      }
      // Node serializes this prefix before the registry's first protocol frame.
      child.stdin.write(daemon)
      return {
        input: child.stdout, output: child.stdin,
        security: { kind: 'authenticated-transport' }, ended, close,
      }
    },
  }
}
