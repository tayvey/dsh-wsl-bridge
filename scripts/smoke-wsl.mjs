import assert from 'node:assert/strict'
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { hostId, uncPath, wslTarget } from '../lib/paths.js'
import { listDistributions } from '../lib/transport.js'
import { harness } from '../test/harness.mjs'
import { createProject, verifySkill, verifyTerminal, verifyTools } from '../test/verify-tools.mjs'

const signal = AbortSignal.timeout(90_000)
const names = await listDistributions(signal)
const distro = process.argv[2] ?? names[0]
assert(names.includes(distro), '未找到所选 WSL 2 发行版')
const stateDir = await mkdtemp(join(tmpdir(), 'dsh-wsl-test-'))
const project = await mkdtemp(uncPath({ distro, cwd: '/tmp/dsh 项目 ' }))
const { cwd } = wslTarget(project)
let h
try {
  await createProject(project)
  h = await harness({ stateDir })
  assert((await h.request(undefined, signal)).distros.includes(distro))
  const browse = path => h.request({ op: 'browse', distro, path }, signal)
  const listing = await browse(cwd)
  assert.equal(listing.path, cwd)
  if (process.argv[3]) {
    const additional = await browse(process.argv[3])
    assert.equal(additional.path, process.argv[3])
  }
  const pick = () => h.request({ op: 'pick', distro, path: cwd }, signal)
  const result = await pick()
  assert.equal(h.ctx.workspaceRegistry.list().length, 0)
  const workspace = await h.ctx.workspaceRegistry.create(result.path)
  assert.equal(workspace.title, basename(project))
  assert.equal((await h.ctx.workspaceRegistry.create((await pick()).path)).id, workspace.id)
  const agent = await h.agent(workspace.path)
  await workspace.attachSession(agent.id)
  const previews = h.previews
  assert.notEqual(previews, h.ctx.fs)
  const root = await previews.resolve(workspace.path, { signal })
  const file = await previews.resolve('note.txt', { cwd: workspace.path, signal })
  assert(previews.contains(root, file))
  assert((await previews.listDir(root, signal)).some(entry => entry.name === 'note.txt'))
  assert.equal((await Array.fromAsync(await previews.streamText(file, signal))).join(''), 'linux fixture\n')
  assert.equal(Buffer.from(await previews.readByteRange(file, { offset: 6, length: 7 }, signal)).toString(), 'fixture')
  const event = Promise.withResolvers()
  const unwatch = await previews.watch(root, error => error ? event.reject(error) : event.resolve(), signal)
  try {
    const watched = join(project, 'watch.txt')
    await writeFile(watched, 'change from Windows')
    await Promise.race([event.promise, new Promise((_, reject) => {
      AbortSignal.timeout(5000).addEventListener('abort', () => reject(new Error('No Linux watch event')))
    })])
    assert.equal((await previews.stat(file, signal)).type, 'file')
  } finally {
    await unwatch()
  }
  const native = await previews.resolve(stateDir, { signal })
  assert.equal(previews.processPath(native), h.ctx.fs.processPath(await h.ctx.fs.resolve(stateDir, { signal })))
  const local = await h.agent(stateDir)
  assert.equal(h.ctx.workingDirectory.host(local.session), undefined)
  assert(h.ctx.tools.get('pwsh', local) && !h.ctx.tools.get('bash', local))
  assert.equal((await local.ctx.get('subprocess').terminalEnvironment(signal)).platform, 'windows')
  await verifyTerminal(agent, workspace.path, cwd)
  await h.ctx.workingDirectory.set(local, workspace.path, signal)
  assert(h.ctx.tools.get('bash', local) && !h.ctx.tools.get('pwsh', local))
  await h.ctx.workingDirectory.set(local, stateDir, signal)
  assert.equal(h.ctx.workingDirectory.host(local.session), undefined)
  assert(h.ctx.tools.get('pwsh', local) && !h.ctx.tools.get('bash', local))
  const skills = await h.ctx.skills.list({ cwd, host: hostId(distro), scope: agent, signal })
  const userSkills = skills.filter(s => s.path?.startsWith(listing.home + '/.agents/skills/') || s.path?.startsWith(listing.home + '/.dsh/skills/'))
  assert(skills.some(s => s.name === 'wsl-smoke'))
  const menu = await h.catalog().list({ cwd: workspace.path, scope: agent, signal })
  const verifyMenu = async items => {
    for (const skill of skills.filter(s => s.name === 'wsl-smoke' || userSkills.includes(s))) {
      const item = items.find(s => s.name === skill.name)
      assert(item?.path)
      assert.deepEqual(wslTarget(item.path), { distro, cwd: skill.path })
      await access(item.path)
    }
  }
  await verifyMenu(menu)
  const global = userSkills.find(s => s.invocation.modelInvocable && s.invocation.userInvocable)
  if (global) await verifySkill(h, agent, global.name, global.resourceBase.path)
  assert.deepEqual(await h.catalog().list({ cwd: stateDir, scope: local, signal }),
    await h.ctx.skills.list({ cwd: stateDir, scope: local, signal }))
  await verifyTools(h, agent, distro, cwd, project, listing.ripgrep)
  await h.ctx.workingDirectory.ensure(agent, signal)
  assert.equal(h.ctx.workingDirectory.host(agent.session)?.id, hostId(distro))
  const sessionId = agent.id
  await h.ctx.sessions.flush(agent.session)
  await workspace.setTitle(basename(project) + ' · WSL ' + distro)
  const switches = agent.session.snapshotEvents().filter(e => e.type === 'workspace-root/change').length
  await h.close()
  h = await harness({ stateDir })
  const restored = h.ctx.workspaceRegistry.list().find(w => w.path === result.path)
  assert(restored?.sessionIds.includes(sessionId))
  assert.equal(restored.title, basename(project))
  const cold = await h.catalog().list({ cwd: result.path, signal })
  await verifyMenu(cold)
  const resumed = (await h.ctx.agents.resume({ resumeSessionId: sessionId })).agent
  assert.equal(resumed.session.snapshotEvents().filter(e => e.type === 'workspace-root/change').length, switches)
  assert.deepEqual(h.ctx.workingDirectory.host(resumed.session), { id: hostId(distro), cwd })
  const read = await h.call(resumed, 'read', { file_path: 'output.txt' })
  assert.match(read.text, /edited in linux/)
  console.log('WSL 2 integration passed', { distro, cwd, ripgrep: listing.ripgrep, sandbox: listing.sandbox, userSkills: userSkills.length })
} finally {
  await h?.close()
  await rm(project, { recursive: true, force: true })
  await rm(stateDir, { recursive: true, force: true })
}
// Windows node-pty can retain the ConPTY output worker after handle.done
// and terminate(). Only finish this standalone runner after DSH disposal,
// temp cleanup and confirmation that no child process is still active.
setTimeout(() => {
  const resources = process.getActiveResourcesInfo()
  assert(resources.includes('MessagePort') &&
    resources.every(kind => ['MessagePort', 'PipeWrap', 'TTYWrap'].includes(kind)), resources.join(', '))
  process.exit(process.exitCode ?? 0)
}, 1500).unref()
