import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { harness } from './harness.mjs'
import { linuxTransport } from './linux-transport.mjs'
import { uncPath } from '../lib/paths.js'

async function fixture(t, fileMode = 'workspace-write') {
  const home = await mkdtemp(join(tmpdir(), 'dsh-wsl-files-'))
  const project = join(home, '文件 demo')
  await mkdir(project)
  const bytes = { sent: 0, received: 0 }
  const h = await harness({ fileMode, discover: async () => ['Arch'], transport: () => linuxTransport(home, bytes) })
  t.after(async () => {
    await h.close()
    await rm(home, { recursive: true, force: true })
  })
  const cwd = '//wsl.localhost/Arch' + project
  return { h, bytes, home, cwd, project, fs: h.previews }
}

const linux = { skip: process.platform !== 'linux' }
test('workspace files resolve, enumerate and read in Linux while Windows paths stay on the local provider', linux, async t => {
  const { h, project, cwd, home, fs } = await fixture(t)
  assert.notEqual(fs, h.ctx.fs)
  const signal = AbortSignal.timeout(10000)
  const options = { cwd, signal }
  await writeFile(join(project, 'a b.md'), 'WSL 中文')
  await mkdir(join(project, 'x'))
  await symlink('a b.md', join(project, 'alias'))
  await symlink('missing', join(project, 'broken'))
  await symlink(home, join(project, 'outside'))
  const root = await fs.resolve(cwd, { signal })
  const file = await fs.resolve('a b.md', options)
  assert.equal(fs.processPath(file), uncPath({ distro: 'Arch', cwd: join(project, 'a b.md') }))
  assert(fs.contains(root, file))
  assert(!fs.contains(root, await fs.resolve('../', options)))
  assert(!fs.contains(root, await fs.resolve('outside', options)))
  assert.match(fs.fileUrl(file), /a%20b.md$/)
  assert.equal((await fs.lstat('alias', options, signal)).type, 'symlink')
  assert.equal(await fs.lstat('missing', options, signal), undefined)
  assert.equal((await fs.stat(file, signal)).size, 10)
  assert.deepEqual((await fs.listDir(root, signal)).map(({ name, type, size }) => [name, type, size]), [
    ['a b.md', 'file', 10], ['alias', 'file', 10], ['broken', 'other', undefined],
    ['outside', 'directory', undefined], ['x', 'directory', undefined],
  ])
  h.ctx.provide('workspaceFiles', { config: { maxEntries: 2 } })
  // The one extra row lets DSH set its truncated flag.
  assert.equal((await fs.listDir(root, signal)).length, 3)
  const alias = await fs.resolve('\\\\wsl$\\Arch' + project + '/a b.md', options)
  assert.equal(alias.targetKey, file.targetKey)
  assert.equal(Buffer.from(await fs.readBytes(file, signal, 100)).toString(), 'WSL 中文')
  await assert.rejects(fs.readBytes(file, signal, 5), { code: 'FS_TOO_LARGE' })
  assert.equal(Buffer.from(await fs.readByteRange(file, { offset: 4, length: 3 }, signal)).toString(), '中')
  assert.equal((await fs.readByteRange(file, { offset: 800, length: 10 }, signal)).length, 0)
  await assert.rejects(fs.listDir(root, AbortSignal.abort()), { name: 'AbortError' })
  const local = await fs.resolve(join(project, 'a b.md'))
  assert.equal(fs.processPath(local), join(project, 'a b.md'))
  assert.equal(await fs.contains(local, file), false)
})

test('preview reads stop at page boundaries, carry UTF-8 across chunks and reject binary data', linux, async t => {
  const { fs, project, cwd, bytes } = await fixture(t)
  const body = 'x'.repeat(128 * 1024 - 1) + '测' + 'b'.repeat(600000)
  await writeFile(join(project, 'large'), body)
  const file = await fs.resolve('large', { cwd })
  bytes.received = 0
  for await (const chunk of await fs.streamText(file)) {
    assert.equal(chunk.length, 128 * 1024 - 1)
    break
  }
  assert(bytes.received < 140000, String(bytes.received))
  assert.equal((await Array.fromAsync(await fs.streamText(file))).join(''), body)
  const reading = (await fs.streamText(file))[Symbol.asyncIterator]()
  await reading.next()
  await writeFile(join(project, 'large'), 'external change')
  await assert.rejects(reading.next(), { code: 'FS_STALE_VERSION' })
  for (const invalid of [Buffer.from([65, 0, 66]), Buffer.from([0xec, 0xad])]) {
    await writeFile(join(project, 'large'), invalid)
    await assert.rejects(Array.fromAsync(await fs.streamText(file)), { code: 'FS_NOT_TEXT' })
  }
})

test('real edit and apply_patch preserve exact text while trimming repeated large RPC payloads', linux, async t => {
  const { h, project, cwd, bytes } = await fixture(t)
  const agent = await h.agent(cwd)
  const large = join(project, 'large.txt')
  const body = 'line content aaaaaaaaaa\r\n'.repeat(14000) + 'old\r\n' + 'tail bbbbbbbbbbb\r\n'.repeat(14000)
  await writeFile(large, body)
  const change = (from, to) => ({ input: '*** Begin Patch\n*** Update File: large.txt\n@@\n-' + from + '\n+' + to + '\n*** End Patch' })
  const call = async (tool, args) => {
    bytes.sent = bytes.received = 0
    const result = await h.call(agent, tool, args)
    assert.equal(result.error, false, result.text)
    t.diagnostic(tool + ': sent ' + bytes.sent + ', received ' + bytes.received)
    assert(bytes.sent < 100000)
    assert(bytes.received < body.length * 1.2, String(bytes.received))
  }
  await call('edit', { file_path: 'large.txt', old_string: 'old', new_string: 'edit' })
  assert.equal(await readFile(large, 'utf8'), body.replace('old', 'edit'))
  await call('apply_patch', change('edit', 'updated'))
  assert.equal(await readFile(large, 'utf8'), body.replace('old', 'updated'))
  const invalid = change('updated', 'should not be written')
  invalid.input = invalid.input.replace('*** End Patch', '*** Update File: large.txt\n@@\n-missing\n+other\n*** End Patch')
  const result = await h.call(agent, 'apply_patch', invalid)
  assert.match(result.text, /mismatch|not match|failed|refused/i)
  assert.equal(await readFile(large, 'utf8'), body.replace('old', 'updated'))
})

test('WSL watches coexist with reads and stay live across atomic replacements', linux, async t => {
  const { project, cwd, fs } = await fixture(t)
  const signal = AbortSignal.timeout(6500)
  const name = join(project, 'name.txt')
  await writeFile(name, 'old')
  const directory = await fs.resolve(cwd)
  const file = await fs.resolve('name.txt', { cwd })
  let hit = Promise.withResolvers()
  const listing = Promise.withResolvers()
  const observe = holder => error => error ? holder().reject(error) : holder().resolve()
  const stop = await fs.watch(directory, observe(() => listing), signal)
  const close = await fs.watch(file, observe(() => hit), signal)
  const expired = new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  try {
    assert.equal((await fs.stat(file, signal)).size, 3)
    await writeFile(name + '.tmp', '替换')
    await rename(name + '.tmp', name)
    await Promise.race([Promise.all([hit.promise, listing.promise]), expired])
    await stop()
    hit = Promise.withResolvers()
    await writeFile(name, 'after')
    await Promise.race([hit.promise, expired])
    assert.equal((await fs.stat(file, signal)).size, 5)
  } finally {
    await stop()
    await close()
  }
  await assert.rejects(fs.watch(file, assert.fail, AbortSignal.abort()), { name: 'AbortError' })
})

test('a version race after patch preflight never overwrites the newer file', linux, async t => {
  const { h, project, cwd } = await fixture(t)
  const agent = await h.agent(cwd)
  const file = join(project, 'race.txt')
  const original = 'prefix\n'.repeat(2000) + 'old\n'
  await writeFile(file, original)
  let intents = 0
  h.ctx.on('fs/edit-intent', async (_target, _exec, next) => {
    if (++intents === 2) await writeFile(file, original + 'external edit\n')
    return next()
  })
  const result = await h.call(agent, 'apply_patch', {
    input: '*** Begin Patch\n*** Update File: race.txt\n@@\n-old\n+new\n*** End Patch',
  })
  assert.equal(intents, 2)
  assert.equal(result.error, true)
  assert.match(result.text, /changed since|stale/i)
  assert.equal(await readFile(file, 'utf8'), original + 'external edit\n')
})

test('replace-all and multi-file patches keep Linux, mixed and repeated line endings consistent', linux, async t => {
  const { h, project, cwd } = await fixture(t)
  const agent = await h.agent(cwd)
  const files = [join(project, 'a'), join(project, 'b')]
  const head = '🥝 文件\n'.repeat(1500)
  await writeFile(files[0], head + 'old\nold\n')
  await writeFile(files[1], head + 'old\r\nlast\r\r\n')
  const edit = await h.call(agent, 'edit', { file_path: 'a', old_string: 'old', new_string: '修改', replace_all: true })
  assert.equal(edit.error, false, edit.text)
  assert.equal(await readFile(files[0], 'utf8'), head + '修改\n修改\n')
  const patch = await h.call(agent, 'apply_patch', {
    input: '*** Begin Patch\n*** Update File: a\n@@\n-修改\n+new\n*** Update File: b\n@@\n-old\n+another\n*** End Patch',
  })
  assert.equal(patch.error, false, patch.text)
  assert.equal(await readFile(files[0], 'utf8'), head + 'new\n修改\n')
  assert.equal(await readFile(files[1], 'utf8'), head + 'another\nlast\r\n')
})

test('optimized edits and patches still enforce the active read-only policy', linux, async t => {
  const { h, project, cwd } = await fixture(t, 'read-only')
  const agent = await h.agent(cwd)
  const locked = join(project, 'locked.txt')
  const body = 'line\n'.repeat(2000) + 'old\n'
  await writeFile(locked, body)
  for (const [name, args] of [
    ['edit', { file_path: 'locked.txt', old_string: 'old', new_string: 'new' }],
    ['apply_patch', { input: '*** Begin Patch\n*** Update File: locked.txt\n@@\n-old\n+new\n*** End Patch' }],
  ]) {
    const result = await h.call(agent, name, args)
    assert.equal(result.error, true, result.text)
    assert.match(result.text, /sandbox|denied|permission/i)
    assert.equal(await readFile(locked, 'utf8'), body)
  }
})
