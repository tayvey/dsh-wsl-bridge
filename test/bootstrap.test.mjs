import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installAsset, nodeAsset, prepareRuntime, runtimeVersions, searchAsset } from '../lib/bootstrap.js'
import { runSetup } from '../lib/transport.js'

const ignore = () => {}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const archive = Buffer.from('test asset')
const asset = { ...nodeAsset('linux-x64'), sha256: digest(archive) }

test('selects the DSH release for the distro, including musl and arm64', () => {
  for (const target of ['linux-x64', 'linux-arm64', 'linux-x64-musl']) {
    const chosen = nodeAsset(target)
    assert.equal(chosen.member, `node-v${runtimeVersions[0]}-${target}/bin/node`)
    assert.match(chosen.sha256, /^[a-f0-9]{64}$/)
    assert.ok(chosen.urls.every(url => url.endsWith(target + '.tar.gz')))
    assert.match(searchAsset(target).integrity, /^sha512-/)
  }
  assert.equal(searchAsset('linux-x64-musl').member, 'package/bin/rg')
  assert.throws(() => nodeAsset('linux-unknown'), /暂不支持/)
})

test('ready hosts are offline, missing search is nonfatal, a missing runtime blocks the connection', async () => {
  const urls = []
  const offline = async url => { urls.push(url); throw new Error('offline') }
  const signal = AbortSignal.timeout(3000)
  const probe = answer => async args => { assert.deepEqual(args, ['probe']); return answer }
  assert.equal(await prepareRuntime(probe('linux-x64 node rg'), signal, ignore, offline), undefined)
  assert.deepEqual(urls, [])
  assert.match(await prepareRuntime(probe('linux-x64 node'), signal, ignore, offline), /无法下载 ripgrep/)
  assert.deepEqual(urls, searchAsset('linux-x64').urls)
  urls.length = 0
  await assert.rejects(prepareRuntime(probe('linux-arm64 rg'), signal, ignore, offline), /无法下载 Node\.js/)
  assert.deepEqual(urls, nodeAsset('linux-arm64').urls)
})

test('a corrupt primary response is discarded before the verified mirror payload reaches WSL', async () => {
  const progress = []
  const calls = []
  const install = async (...args) => { calls.push(args) }
  const responses = [new Response('bad data'), new Response(archive)]
  await installAsset(asset, install, AbortSignal.timeout(2000), text => progress.push(text), async (url, options) => {
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'manual')
    return responses.shift()
  })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], [['install', 'node', digest(archive), asset.member, '-'], archive])
  assert.ok(progress.some(text => text.includes('正在下载 Node.js')))
  assert.ok(progress.at(-1).includes('安装 Node.js'))
})

test('rejects tampering, oversized downloads and insecure redirects before installation', async () => {
  const calls = []
  const install = async (...args) => { calls.push(args) }
  const signal = AbortSignal.timeout(2000)
  await assert.rejects(installAsset(searchAsset('linux-x64'), install, signal, ignore,
    async () => new Response(archive)), /文件校验失败/)
  await assert.rejects(installAsset(asset, install, signal, ignore,
    async () => new Response('x', { headers: { 'content-length': '99999999999' } })), /大小异常/)
  await assert.rejects(installAsset(asset, install, signal, ignore, async url => {
    assert.ok(url.startsWith('https://'))
    return Response.redirect('http://example.test/bad', 302)
  }), /地址无效/)
  assert.deepEqual(calls, [])
})

test('cancellation stops all downloads including the optional tool without trying another source', async () => {
  const controller = new AbortController()
  let downloads = 0
  const download = async () => {
    downloads++
    controller.abort()
    return new Response(archive)
  }
  await assert.rejects(prepareRuntime(async () => 'linux-x64 node', controller.signal, ignore, download), { name: 'AbortError' })
  assert.equal(downloads, 1)
})

test('the installer keeps the login PATH unchanged, reuses private tools and discards partial or corrupt files',
  { skip: process.platform !== 'linux' || !['x64', 'arm64'].includes(process.arch) }, async t => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-boot-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const home = join(root, 'test home')
    const bin = join(home, 'bin')
    const cache = join(home, '.cache/dsh-wsl-bridge')
    await mkdir(bin, { recursive: true })
    const launcher = join(root, 'wsl')
    // Strip the wsl.exe switches and use a private login profile and PATH.
    await writeFile(launcher, `#!/bin/sh
shift 5
export DSH_TEST_HOME="$(dirname "$0")/test home"
export HOME="$DSH_TEST_HOME"
exec "$@"
`, { mode: 0o700 })
    for (const name of ['uname', 'ldd', 'rm', 'cat', 'rmdir', 'mkdir', 'mv', 'chmod', 'tar', 'gzip', 'sha256sum', 'mktemp']) {
      await symlink('/usr/bin/' + name, join(bin, name))
    }
    const oldNode = '#!/bin/sh\nexit 1\n'
    await writeFile(join(bin, 'node'), oldNode, { mode: 0o700 })
    const script = 'export HOME="${DSH_TEST_HOME:?}" PATH="$DSH_TEST_HOME/bin"\n' + await readFile('lib/launch.sh', 'utf8')
    const run = runSetup(launcher, 'Distro', script, AbortSignal.timeout(10000))
    const target = (await run(['probe'])).trim()
    assert.match(target, /^linux-(x64|arm64)(-musl)?$/)
    const managed = nodeAsset(target)
    const payload = join(root, managed.member)
    await mkdir(join(payload, '..'), { recursive: true })
    const platform = target.startsWith('linux-x64') ? 'x64' : 'arm64'
    const tool = `#!/bin/sh
if [ "$1" = "-p" ]; then echo linux/${platform}/${runtimeVersions[0]}; fi
`
    await writeFile(payload, tool)
    const { stdout: bytes } = await promisify(execFile)('tar', ['-czf', '-', '-C', root, managed.member], { encoding: 'buffer' })
    const install = async () => installAsset({ ...managed, sha256: digest(bytes) }, run, AbortSignal.timeout(5000),
      ignore, async () => new Response(bytes))
    await assert.rejects(run(['install', 'node', digest(bytes), managed.member, '-'], bytes.subarray(0, 4)), /传输校验失败/)
    assert.deepEqual(await readdir(cache), [])
    await install()
    assert.equal((await run(['probe'])).trim(), target + ' node')
    assert.equal(await readFile(join(bin, 'node'), 'utf8'), oldNode)
    const path = join(cache, 'node-' + runtimeVersions[0] + '-' + target)
    await writeFile(path, '#!/bin/sh\nexit 0\n')
    await chmod(path, 0o700)
    assert.equal((await run(['probe'])).trim(), target)
    await install()
    assert.equal(await readFile(path, 'utf8'), tool)
    assert.ok(!(await readdir(cache)).some(file => file.startsWith('.install.')))
  })
