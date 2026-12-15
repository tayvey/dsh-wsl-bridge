import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import { bindSkillCatalog } from '../lib/catalog.js'
import { bindTerminals } from '../lib/terminal.js'
import { catalogContexts } from './catalog.mjs'

test('skills/list uses the gateway scope for UNC requests and keeps the original Linux definition', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const lookups = []
  const linux = { name: 'linux', path: '/home/me/.agents/skills/demo/SKILL.md',
    resourceBase: { kind: 'directory', host: 'wsl2:arch', path: '/home/me/.agents/skills/demo' } }
  const provider = {
    async list(options) {
      lookups.push(options)
      return [
        { name: 'win', resourceBase: { kind: 'directory', path: 'C:\\skills' } },
        linux,
        { name: 'builtin' },
      ]
    },
  }
  ctx.provide('skills', provider)
  const { bridge, catalog } = catalogContexts(ctx)
  bindSkillCatalog(bridge, {
    async register(distro) { assert.equal(distro, 'Arch'); return 'wsl2:arch' },
  })
  const scope = {}
  const options = { cwd: '//wsl$/Arch/home/me/app', scope }
  const items = await catalog().list(options)
  assert.deepEqual(items.map(item => item.name), ['linux', 'builtin'])
  assert.equal(items[0].path, String.raw`\\wsl.localhost\Arch\home\me\.agents\skills\demo\SKILL.md`)
  assert.equal(linux.path, '/home/me/.agents/skills/demo/SKILL.md')
  assert.deepEqual(lookups[0], { host: 'wsl2:arch', cwd: '/home/me/app', scope })
  assert.equal(lookups[0].scope, scope)
  assert.equal(ctx.get('skills'), provider)
  const local = { cwd: 'D:\\project' }
  assert.equal((await catalog().list(local)).length, 3)
  assert.equal(lookups[1], local)
})

test('terminal selection follows the calling agent and rejects disconnected or mismatched workspaces', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const windows = { platform: 'windows', defaultShell: 'cmd.exe' }
  ctx.provide('subprocess', {
    async terminalEnvironment() { return windows },
    async spawnTerminal() { return 'local terminal' },
  })
  ctx.provide('workingDirectory', { get: session => session.path, host: session => session.selected })
  const label = Symbol('terminal')
  const loop = ctx.isolate('subprocess', label)
  bindTerminals(ctx.isolate('subprocess', label))
  const select = session => createScope(loop, { session, id: 'example' }).ctx.get('subprocess')
  const local = select({ path: 'C:\\project' })
  const session = { path: '//wsl.localhost/Arch/home/me' }
  const remote = select(session)
  await assert.rejects(remote.terminalEnvironment(), /尚未连接/)
  session.selected = { id: 'wsl2:arch', cwd: '/home/me' }
  assert.equal((await remote.terminalEnvironment()).defaultShell, '/bin/bash')
  assert.equal((await local.terminalEnvironment()).defaultShell, 'cmd.exe')
  assert.equal(await local.spawnTerminal({ cwd: 'C:\\project' }), 'local terminal')
  await assert.rejects(remote.spawnTerminal({ cwd: '//wsl$/Arch/other' }), /仅支持/)
  await assert.rejects(local.spawnTerminal({ cwd: session.path }), /仅支持/)
  assert.throws(() => remote.spawn({}), /执行主机/)
})
