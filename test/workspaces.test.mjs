import assert from 'node:assert/strict'
import test from 'node:test'
import { controller } from '../lib/index.js'
import { Workspaces } from '../lib/workspaces.js'
import { harness } from './harness.mjs'

function fixture() {
  const registrations = new Set()
  const rows = []
  const requests = []
  const ctx = {
    execHosts: {
      handle: name => name,
      register({ handle }) {
        assert(!registrations.has(handle))
        registrations.add(handle)
        return () => registrations.delete(handle)
      },
      capabilities: async () => ({ home: '/home/me', platform: 'linux', sandbox: { enforcement: 'full' } }),
      define: () => async (handle, args, options) => {
        requests.push({ handle, args, options })
        if (args.path === '/missing') throw new Error('ENOENT')
        return { path: args.path === '/link' ? '/home/me/project' : args.path, folders: [], ripgrep: true, truncated: false }
      },
    },
    workspaceRegistry: {
      list: () => rows,
      resolveByPath: async () => undefined,
      async create(path, title) {
        await new Promise(resolve => setImmediate(resolve))
        const workspace = { path, title }
        rows.push(workspace)
        return workspace
      },
    },
  }
  const workspaces = new Workspaces(ctx, async () => ['Arch', 'Ubuntu'], () => ({}))
  return { workspaces, rows, registrations, requests }
}

test('progress is scoped to an active distribution and status polling never starts a distro', async () => {
  const { workspaces, registrations } = fixture()
  workspaces.transport = (name, executable, report) => {
    report({ progress: '正在准备 ' + name })
    return {}
  }
  const api = controller(workspaces)
  const status = async distro => (await api(new Request('http://localhost/api/test', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'status', distro }),
  }))).json()
  assert.deepEqual(await status('Arch'), {})
  assert.equal(registrations.size, 0)
  await workspaces.register('Arch')
  assert.deepEqual(await status('ARCH'), { progress: '正在准备 Arch' })
  assert.deepEqual(await status('Ubuntu'), {})
  workspaces.dispose()
  assert.deepEqual(await status('Arch'), {})
})

test('directory checks are read-only and use the Linux home, not the Windows home', async () => {
  const { workspaces, requests } = fixture()
  const result = await workspaces.directory('Arch', '~/project', true, AbortSignal.timeout(1000))
  assert.equal(result.path, '/home/me/project')
  assert.equal(requests[0].handle, 'wsl2:arch')
  assert.deepEqual(requests[0].options.sandbox, { mode: 'read-only', workspaceRoot: '/home/me' })
})

test('pick validates without registering and returns an existing UNC spelling for native adoption', async () => {
  const { workspaces, rows } = fixture()
  const pick = () => workspaces.pick('Arch', '/link', AbortSignal.timeout(1000))
  assert.equal((await pick()).path, String.raw`\\wsl.localhost\Arch\home\me\project`)
  assert.deepEqual(rows, [])
  const existing = { path: '//wsl$/Arch/home/me/project', title: '我的项目' }
  rows.push(existing)
  assert.equal((await pick()).path, existing.path)
  assert.equal(existing.title, '我的项目')
  await assert.rejects(workspaces.pick('Arch', '/missing', AbortSignal.timeout(1000)), /ENOENT/)
})

test('only the old auto-generated title of a WSL workspace is migrated, without starting Linux', async () => {
  const { workspaces, rows, registrations } = fixture()
  const changes = []
  const row = (path, title) => ({ path, title, async setTitle(value) { changes.push(value); this.title = value } })
  rows.push(row('//wsl$/Arch/home/demo', 'demo · WSL Arch'),
    row('//wsl.localhost/Ubuntu/tmp/demo', '自定义 · WSL Ubuntu'),
    row('D:/demo', 'demo · WSL Arch'), row('//wsl.localhost/Arch/', '/ · WSL Arch'))
  await workspaces.migrateTitles()
  await workspaces.migrateTitles()
  assert.deepEqual(changes, ['demo', '/'])
  assert.deepEqual(rows.map(row => row.title), ['demo', '自定义 · WSL Ubuntu', 'demo · WSL Arch', '/'])
  assert.equal(registrations.size, 0)
})

test('parallel adds, aliases, symlinks and multiple distributions retain workspace identity', async () => {
  const { workspaces, rows, registrations } = fixture()
  const add = (name, path) => workspaces.add(name, path, AbortSignal.timeout(1000))
  const results = await Promise.all([add('Arch', '/link'), add('Arch', '~/project')])
  assert.equal(results.filter(r => r.created).length, 1)
  assert.equal(rows[0].title, 'project')
  assert.equal(rows[0].path, '\\\\wsl.localhost\\Arch\\home\\me\\project')
  rows[0].path = rows[0].path.replace('wsl.localhost', 'wsl$')
  assert.equal((await add('Arch', '~/project')).created, false)
  assert.equal((await add('Ubuntu', '~/project')).created, true)
  assert.equal(rows.length, 2)
  assert.equal(registrations.size, 2)
  workspaces.dispose()
  assert.equal(registrations.size, 0)
  await assert.rejects(add('Arch', '/home'), { name: 'AbortError' })
})

test('rejects unlisted distributions, missing directories, invalid requests and cancellation before creation', async () => {
  const { workspaces, rows, registrations } = fixture()
  const api = controller(workspaces)
  const request = body => api(new Request('http://localhost/api/test', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }))
  assert.deepEqual(await (await api(new Request('http://localhost/api/test'))).json(), { distros: ['Arch', 'Ubuntu'] })
  assert.equal((await request({ op: 'add', distro: 'Other', path: '/tmp' })).status, 400)
  assert.equal(registrations.size, 0)
  assert.equal((await request({ op: 'add', distro: 'Arch', path: '/missing' })).status, 400)
  assert.equal((await request({ op: 'exec', distro: 'Arch', path: '/tmp' })).status, 400)
  assert.equal((await api(new Request('http://localhost', { method: 'POST', body: '{}' }))).status, 415)
  await assert.rejects(workspaces.add('Arch', '/tmp', AbortSignal.abort()), { name: 'AbortError' })
  assert.deepEqual(rows, [])
})

test('DSH keeps Windows tools local and rejects missing WSL hosts before the first turn', async t => {
  const h = await harness({ discover: async () => [] })
  t.after(() => h.close())
  const local = await h.agent(process.cwd())
  assert.equal(h.ctx.workingDirectory.host(local.session), undefined)
  assert.equal(h.ctx.tools.get('pwsh', local).name, 'pwsh')
  assert.equal(h.ctx.tools.get('bash', local), undefined)
  await assert.rejects(h.agent('//wsl.localhost/unavailable/tmp'), /未找到 WSL 2/)
  assert.equal(h.ctx.agents.list().length, 1)
})
