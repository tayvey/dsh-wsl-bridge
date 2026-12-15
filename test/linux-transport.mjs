import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Exercise DSH's actual remote filesystem provider with a private Linux HOME.
export function linuxTransport(home, bytes) {
  return {
    async open() {
      const daemon = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-exec-host/daemon.js'))
      // Give the daemon standard pipes like wsl.exe. Node's default socket
      // pairs can look closed inside Linux environments that restrict sockets.
      const child = spawn('/bin/bash', ['-o', 'pipefail', '-c', 'cat | "$@" | cat', 'test-host',
        process.execPath, daemon, 'serve', '--stdio'], {
        env: { ...process.env, HOME: home }, stdio: ['pipe', 'pipe', 'inherit'],
      })
      if (bytes) {
        child.stdout.on('data', chunk => { bytes.received += chunk.length })
        const write = child.stdin.write.bind(child.stdin)
        child.stdin.write = (chunk, ...args) => {
          bytes.sent += chunk.length
          return write(chunk, ...args)
        }
      }
      const ended = new Promise(resolve => {
        child.once('error', resolve)
        child.once('close', code => resolve(new Error('Linux test host exited: ' + code)))
      })
      return {
        input: child.stdout, output: child.stdin, security: { kind: 'authenticated-transport' },
        ended, close: () => child.stdin.end(),
      }
    },
  }
}
