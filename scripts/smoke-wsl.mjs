import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { hostId, uncPath, wslTarget } from '../lib/paths.js'
import { listDistributions } from '../lib/transport.js'
import { harness } from '../test/harness.mjs'
import { createProject, verifyTerminal, verifyTools } from '../test/verify-tools.mjs'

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
  const add = () => h.request({ op: 'add', distro, path: cwd }, signal)
  const result = await add()
  assert.equal(result.created, true)
  assert.equal((await add()).created, false)
  const workspace = h.ctx.workspaceRegistry.list()[0]
  const agent = await h.agent(workspace.path)
  await workspace.attachSession(agent.id)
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
  assert(menu.some(s => s.name === 'wsl-smoke' && s.path.startsWith(cwd + '/')))
  for (const skill of userSkills) assert(menu.some(item => item.path === skill.path))
  assert.deepEqual(await h.catalog().list({ cwd: stateDir, scope: local, signal }),
    await h.ctx.skills.list({ cwd: stateDir, scope: local, signal }))
  await verifyTools(h, agent, distro, cwd, project, listing.ripgrep)
  await h.ctx.workingDirectory.ensure(agent, signal)
  assert.equal(h.ctx.workingDirectory.host(agent.session)?.id, hostId(distro))
  const sessionId = agent.id
  await h.ctx.sessions.flush(agent.session)
  const switches = agent.session.snapshotEvents().filter(e => e.type === 'workspace-root/change').length
  await h.close()
  h = await harness({ stateDir })
  assert(h.ctx.workspaceRegistry.list().some(w => w.path === result.path && w.sessionIds.includes(sessionId)))
  const cold = await h.catalog().list({ cwd: result.path, signal })
  assert(cold.some(s => s.name === 'wsl-smoke'))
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
