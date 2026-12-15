import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { agentEvents } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { hostId } from '../lib/paths.js'

export async function createProject(directory) {
  const skill = join(directory, '.agents', 'skills', 'wsl-smoke')
  await mkdir(skill, { recursive: true })
  await writeFile(join(skill, 'SKILL.md'), '---\nname: wsl-smoke\ndescription: Test the WSL skill provider\n---\n\nWSL skill content.\n')
  await writeFile(join(directory, 'note.txt'), 'linux fixture\n')
}

export async function verifyTerminal(agent, path, cwd) {
  const runtime = agent.ctx.get('subprocess')
  const signal = AbortSignal.timeout(20000)
  assert.deepEqual(await runtime.terminalEnvironment(signal), { platform: 'posix', defaultShell: '/bin/bash' })
  assert.equal(await runtime.resolveExecutable('bash', undefined, signal), '/bin/bash')
  await assert.rejects(runtime.resolveExecutable('pwsh', undefined, signal), { name: 'SubprocessExecutableNotFoundError' })
  const spec = {
    argv: ['/bin/bash', '-i'], cwd: path, rows: 25, cols: 160, terminalType: 'xterm-256color', shellActivity: true,
    graceMs: 1000, signal, env: { DSH_SESSION_ID: agent.id },
  }
  await assert.rejects(runtime.spawnTerminal({ ...spec, argv: ['other', ...spec.argv] }), /仅支持/)
  await assert.rejects(runtime.spawnTerminal({ ...spec, env: { ...spec.env, HISTFILE: '' } }), /仅支持/)
  const handle = await runtime.spawnTerminal(spec)
  let output = ''
  handle.output.setEncoding('utf8')
  handle.output.on('data', data => { output += data })
  try {
    await handle.write("unset HISTFILE && printf 'TTY-%s-%s\\n' \"$(uname -s)\" \"$PWD\" && exit\r")
    const result = await Promise.race([handle.done, new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })])
    assert.equal(result.exitCode, 0)
    assert(output.includes('TTY-Linux-' + cwd), 'WSL terminal did not report the Linux project directory')
  } finally {
    await handle.terminate()
  }
}

export async function verifySkill(h, agent, name, directory) {
  const signal = AbortSignal.timeout(30000)
  const messages = [createUserMessage({ content: [{ type: 'text', text: '/' + name }], source: { kind: 'user' } })]
  const decision = await agentEvents(h.ctx, agent).waterfall('agent/pre-step', {
    modelSelection: { provider: 'mock', model: 'mock' }, messages, turn: 1, step: 1, signal,
  }, async () => ({ kind: 'enter', messages }))
  assert.equal(decision.kind, 'enter')
  assert(decision.messages.some(m => m.source.kind === 'skill-catalog' && JSON.stringify(m).includes(name)))
  const invocation = decision.messages.find(m => m.source.kind === 'skill-invocation' && m.source.name === name)
  assert(invocation && JSON.stringify(invocation.content).includes(directory), 'slash command uses Linux resources')
  const skill = await h.call(agent, 'skill', { name })
  assert.equal(skill.error, false)
  assert(skill.text.includes(directory), 'skill tool uses Linux resources')
  return skill.text
}

export async function verifyTools(h, agent, distro, cwd, diskPath, hasRg) {
  const { ctx } = h
  assert.deepEqual(ctx.workingDirectory.host(agent.session), { id: hostId(distro), cwd })
  const names = ctx.tools.getAll(agent).map(t => t.name)
  assert(names.includes('bash') && !names.includes('pwsh') && !names.includes('change_host'))
  const signal = AbortSignal.timeout(30000)
  const prompt = await ctx.systemPrompt.assemble({ agent, scope: agent, session: agent.session, signal })
  assert(prompt.contexts.some(entry => entry.name === 'working-directory:current' && entry.text.includes(cwd)))
  assert(prompt.sections.some(section => section.text.includes('Linux in WSL 2')))
  assert(!prompt.sections.some(section => section.text.includes('On Windows a killed process')))
  assert.match(await verifySkill(h, agent, 'wsl-smoke', cwd + '/.agents/skills/wsl-smoke'), /WSL skill content/)
  const call = async (name, args) => {
    const result = await h.call(agent, name, args)
    assert.equal(result.error, false, name + ': ' + result.text)
    return result.text
  }
  const text = await call('bash', { command: 'uname -s && pwd', description: 'Check Linux runtime' })
  assert(text.includes('Linux\n' + cwd), text)
  assert.match(await call('read', { file_path: 'note.txt' }), /linux fixture/)
  await call('write', { file_path: 'output.txt', content: 'wsl result\n' })
  await call('edit', { file_path: 'output.txt', old_string: 'wsl result', new_string: 'edited in linux' })
  assert.equal(await readFile(join(diskPath, 'output.txt'), 'utf8'), 'edited in linux\n')
  await call('apply_patch', { input: '*** Begin Patch\n*** Add File: patched.txt\n+patched in WSL\n*** End Patch' })
  assert.match(await readFile(join(diskPath, 'patched.txt'), 'utf8'), /patched in WSL/)
  const original = 'unchanged\r\n'.repeat(2000) + 'previous\r\n'
  await call('write', { file_path: 'existing.txt', content: original })
  await call('apply_patch', { input: '*** Begin Patch\n*** Update File: existing.txt\n@@\n-previous\n+updated\n*** End Patch' })
  assert.equal(await readFile(join(diskPath, 'existing.txt'), 'utf8'), original.replace('previous', 'updated'))
  if (hasRg) {
    assert.match(await call('glob', { pattern: '**/*.txt' }), /output\.txt/)
    assert.match(await call('grep', { pattern: 'edited in linux' }), /output\.txt/)
  }
  // DSH must refuse local execution if another plugin drops the selection.
  agent.session.append('workspace-root/change', { cwd: ctx.workingDirectory.get(agent.session) })
  const refused = await h.call(agent, 'bash', { command: 'pwd', description: 'Check host guard' })
  assert.equal(refused.error, true)
  assert.match(refused.text, /WSL/)
}
