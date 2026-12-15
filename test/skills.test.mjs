import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { uncPath } from '../lib/paths.js'
import { harness } from './harness.mjs'
import { createProject, verifySkill } from './verify-tools.mjs'
import { linuxTransport } from './linux-transport.mjs'

test('WSL catalog, slash commands and skill tool agree on both Linux home roots and project overrides',
  { skip: process.platform !== 'linux' }, async t => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-wsl-skills-'))
    const project = join(home, 'project')
    const h = await harness({ discover: async () => ['Arch'], transport: () => linuxTransport(home) })
    t.after(async () => {
      await h.close()
      await rm(home, { recursive: true, force: true })
    })
    await createProject(project)
    await mkdir(join(project, '.git'))
    const globals = [['.agents', 'user-agents'], ['.dsh', 'user-dsh']]
    for (const [root, name] of [...globals, ['.dsh', 'wsl-smoke']]) {
      const directory = join(home, root, 'skills', name)
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, 'SKILL.md'), '---\nname: ' + name + '\ndescription: fixture\n---\nLinux ' + name)
    }
    const unc = cwd => uncPath({ distro: 'Arch', cwd })
    const cwd = '//wsl.localhost/Arch' + project
    const cold = await h.catalog().list({ cwd })
    const agent = await h.agent(cwd)
    const live = await h.catalog().list({ cwd, scope: agent })
    for (const [root, name] of globals) {
      const directory = join(home, root, 'skills', name)
      for (const catalog of [cold, live]) {
        assert.equal(catalog.find(s => s.name === name)?.path, unc(join(directory, 'SKILL.md')))
      }
      const text = await verifySkill(h, agent, name, directory)
      assert(text.includes('Linux ' + name))
    }
    const directory = join(project, '.agents/skills/wsl-smoke')
    assert.deepEqual(live.filter(s => s.name === 'wsl-smoke').map(s => s.path), [unc(join(directory, 'SKILL.md'))])
    assert.match(await verifySkill(h, agent, 'wsl-smoke', directory), /WSL skill content/)
  })
