import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createRoot } from 'react-dom/client'
import React, { act } from 'react'
import pkg from '../package.json' with { type: 'json' }

const api = 'https://api.github.com/repos/tayvey/dsh-wsl-bridge'

async function renderSettings(t, { github = () => new Response(null, { status: 404 }), manager, workspace } = {}) {
  const dom = new JSDOM('<main></main>', { url: 'https://example.test/desktop/' })
  const { window } = dom
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(window.document.querySelector('main'))
  let dispose
  t.after(async () => {
    await act(() => root.unmount())
    dispose()
    window.close()
    delete globalThis.window
    delete globalThis.document
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  })
  const entries = {}
  const requests = []
  const checks = []
  window.__ModuleLoader__ = {
    load({ id, factory }) {
      assert.equal(id, pkg.name)
      const plugin = factory(name => { assert.equal(name, 'react'); return React })
      plugin.apply({
        get(name) { assert.equal(name, 'remote.pluginManager'); return manager },
        effect(start) { dispose = start() },
        slots: {
          inject: (_, mount) => mount(),
          register: ({ name }, component) => { entries[name] = component; return () => {} },
        },
      })
    },
  }
  window.fetch = async (url, options) => {
    if (typeof url === 'string' && url.startsWith(api + '/')) {
      const path = url.slice(api.length)
      checks.push(path)
      assert.equal(options.credentials, 'omit')
      assert.equal(options.referrerPolicy, 'no-referrer')
      assert.equal(options.redirect, 'error')
      assert.equal(options.body, undefined)
      return github(path, options)
    }
    assert.equal(url.pathname, '/desktop/api/dsh-wsl-bridge/workspaces')
    assert.equal(options.mode, 'same-origin')
    const body = options.body && JSON.parse(options.body)
    if (!body) return Response.json({ distros: ['Arch', 'Ubuntu'] })
    requests.push(body)
    if (workspace) return workspace(body, options.signal)
    if (body.op === 'add') return Response.json({ created: true, title: 'demo · WSL Arch' })
    return Response.json({ path: body.path === '~' ? '/home/me' : body.path, home: '/home/me',
      folders: ['demo'], sandbox: true, ripgrep: true })
  }
  await import('../lib/client.js?' + encodeURIComponent(t.name))
  const open = () => act(async () => root.render(React.createElement(entries['settings.section'])))
  await open()
  const click = text => act(async () => {
    const node = [...window.document.querySelectorAll('button')].find(button => button.textContent.includes(text))
    assert(node && !node.disabled, text)
    node.click()
  })
  return { root, requests, checks, click, open, dispose }
}

test('a slow first connection shows per-distro progress, supports cancellation and can be retried', async t => {
  let pending
  const { click, requests } = await renderSettings(t, { workspace(body, signal) {
    if (body.op === 'status') return Response.json({ progress: '正在下载 Node.js · 10 / 56 MB' })
    if (pending) return Response.json({ created: true, title: 'demo', warning: '无法下载 ripgrep。' })
    pending = signal
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  } })
  await click('浏览')
  await act(async () => new Promise(resolve => setTimeout(resolve, 600)))
  assert.deepEqual(requests.at(-1), { op: 'status', distro: 'Arch' })
  assert.match(document.body.textContent, /10 \/ 56 MB/)
  await click('取消')
  assert.equal(pending.aborted, true)
  assert.doesNotMatch(document.body.textContent, /正在下载/)
  await click('添加工作区')
  assert.match(document.body.textContent, /已添加/)
  assert.match(document.body.textContent, /无法下载 ripgrep/)
})

test('an unavailable update repository does not prevent browsing, adding or switching distros', async t => {
  const { requests, checks, click } = await renderSettings(t)
  assert.deepEqual(checks, ['/tags?per_page=100&page=1'])
  assert.match(document.body.textContent, /GitHub 404/)
  await click('浏览')
  await click('demo')
  assert.equal(window.document.querySelector('input').value, '/home/me/demo')
  await click('添加工作区')
  assert.deepEqual(requests.at(-1), { op: 'add', distro: 'Arch', path: '/home/me/demo' })
  assert.match(document.body.textContent, /已添加/)
  await act(async () => {
    const select = window.document.querySelector('select')
    select.value = 'Ubuntu'
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  assert.equal(window.document.querySelector('input').value, '~')
  assert.doesNotMatch(document.body.textContent, /已添加/)
  assert.equal(checks.length, 1)
})

const head = 'a'.repeat(40)
const previous = 'b'.repeat(40)
const pinned = 'github:tayvey/dsh-wsl-bridge#' + head
const firstTags = '/tags?per_page=100&page=1'
const manifest = '/contents/package.json?ref=' + head
const nextVersion = (Number(pkg.version.split('.')[0]) + 1) + '.10.0'
const tag = (name, sha = head) => ({ name, commit: { sha } })

function githubFixture(version = nextVersion, tags = [tag('v' + version)]) {
  return (path, options) => {
    if (path === firstTags) return Response.json(tags)
    if (path === '/git/ref/heads/main') return Response.json({ object: { type: 'commit', sha: head } })
    if (path === manifest) {
      assert.equal(options.headers.Accept, 'application/vnd.github.raw+json')
      return Response.json({ ...pkg, version })
    }
    assert.fail('Unexpected GitHub request ' + path)
  }
}

function pluginManager(source = 'git+https://github.com/tayvey/dsh-wsl-bridge.git#' + previous) {
  const calls = []
  const bundle = { name: pkg.name, version: pkg.version, source, update: 'git' }
  return {
    calls, bundle,
    async listBundles(options) {
      assert.deepEqual(options, { names: [pkg.name] })
      return { ok: true, value: [bundle] }
    },
    async updateBundle(...args) {
      calls.push(args)
      return { ok: true, value: { step: 'install', result: { application: 'restart-required' } } }
    },
  }
}

test('opening and rechecking follow main only when no stable tags exist, caching each checked commit', async t => {
  let github = githubFixture(pkg.version, [tag('v99.0.0-rc.1'), tag('nightly')])
  const { checks, root, open, click } = await renderSettings(t, { github: (...args) => github(...args) })
  assert.match(document.body.textContent, /已是最新版本 · main/)
  assert.ok(document.body.textContent.includes('v' + pkg.version))
  assert.deepEqual(checks, [firstTags, '/git/ref/heads/main', manifest])
  await click('检查更新')
  assert.deepEqual(checks.slice(3), [firstTags, '/git/ref/heads/main'])
  github = githubFixture(pkg.version)
  await act(() => root.render(null))
  await open()
  assert.deepEqual(checks.slice(5), [firstTags])
  assert.match(document.body.textContent, /已是最新版本 · 正式版/)
  assert.doesNotMatch(document.body.textContent, /更新至|复制安装地址/)
})

test('selects the highest numeric tag across pages and installs its exact commit once on click', async t => {
  const manager = pluginManager()
  const tags = [tag(nextVersion.replace('.10.', '.9.'), previous), ...Array(99).fill(tag('v99.0.0-beta.1'))]
  const fixture = githubFixture(nextVersion, tags)
  const secondTags = '/tags?per_page=100&page=2'
  const { checks } = await renderSettings(t, { manager, github: (path, options) =>
    path === secondTags ? Response.json([tag(nextVersion), tag('0.0.1')]) : fixture(path, options) })
  assert.deepEqual(checks, [firstTags, secondTags, manifest])
  assert.deepEqual(manager.calls, [])
  const update = [...document.querySelectorAll('button')].find(b => b.textContent === '更新至 v' + nextVersion)
  await act(async () => { update.click(); update.click() })
  assert.deepEqual(manager.calls, [[pkg.name, nextVersion, { spec: pinned }]])
  assert.match(document.body.textContent, /重启 DSH/)
})

test('notes are loaded on demand, fall back to tag messages and never change the update target', async t => {
  const manager = pluginManager('github:tayvey/dsh-wsl-bridge#' + previous)
  const oldTag = 'v' + pkg.version
  const fixture = githubFixture(nextVersion, [tag(oldTag, previous), tag(nextVersion), tag('v99.0.0-rc.1')])
  const body = '新增功能。\n<img src="https://example.com/">'
  const { checks, click } = await renderSettings(t, { manager, github: (path, options) => {
    if (path === '/releases/tags/' + nextVersion) return Response.json({ tag_name: nextVersion, body })
    if (path === '/releases/tags/' + oldTag) return new Response(null, { status: 404 })
    if (path === '/git/ref/tags/' + oldTag) return Response.json({ object: { type: 'tag', sha: head } })
    if (path === '/git/tags/' + head) return Response.json({
      tag: oldTag, object: { type: 'commit', sha: previous }, message: pkg.name + ' ' + oldTag + '\n\n旧版说明',
    })
    return fixture(path, options)
  } })
  assert.deepEqual(checks, [firstTags, manifest])
  await click('查看更新内容')
  assert.ok(document.body.textContent.includes(body))
  assert.equal(document.querySelector('img'), null)
  const versions = document.querySelector('select[aria-label="更新内容版本"]')
  assert.deepEqual([...versions.options].map(option => option.value), [nextVersion, oldTag])
  await act(async () => {
    versions.value = oldTag
    versions.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  assert.match(document.body.textContent, /旧版说明/)
  assert.ok(!document.body.textContent.includes(body))
  await click('更新至')
  assert.deepEqual(manager.calls, [[pkg.name, nextVersion, { spec: pinned }]])
})

test('the current version has retriable release notes and rechecking cancels stale requests', async t => {
  let limited = true
  let signal
  const pending = Promise.withResolvers()
  const fixture = githubFixture(pkg.version)
  const { click } = await renderSettings(t, { github: (path, options) => {
    if (path === '/releases/tags/v' + pkg.version) {
      if (limited) return new Response(null, { status: 429 })
      signal = options.signal
      return pending.promise
    }
    return fixture(path, options)
  } })
  await click('查看更新内容')
  assert.match(document.body.textContent, /限制了访问/)
  limited = false
  await click('重试')
  assert.match(document.body.textContent, /正在读取更新内容/)
  await click('检查更新')
  assert.equal(signal.aborted, true)
  await act(async () => pending.resolve(Response.json({ tag_name: 'v' + pkg.version, body: '过期说明' })))
  assert.doesNotMatch(document.body.textContent, /过期说明/)
})

test('archives, unpinned or unrelated origins and missing permissions offer manual instructions', async t => {
  const manager = pluginManager('file:C:/DSH-plugins/dsh-wsl-bridge.tgz')
  manager.bundle.update = undefined
  const { click } = await renderSettings(t, { manager, github: githubFixture() })
  assert.match(document.body.textContent, /卸载旧版/)
  assert.equal(document.querySelector('code').textContent, pinned)
  await click('复制安装地址')
  assert.match(document.body.textContent, /手动复制/)
  let copied
  window.navigator.clipboard = { writeText: async text => { copied = text } }
  await click('手动复制')
  assert.equal(copied, pinned)
  manager.bundle.update = 'git'
  for (const source of ['github:tayvey/dsh-wsl-bridge#main', 'github:other/dsh-wsl-bridge#' + previous,
    'github:tayvey/dsh-nudge#' + previous, 'github:tayvey/dsh-wsl-bridge#' + previous.slice(0, 7)]) {
    manager.bundle.source = source
    await click('检查更新')
    assert.doesNotMatch(document.body.textContent, /更新至/)
    assert.equal(document.querySelector('code').textContent, pinned)
  }
  manager.listBundles = async () => ({ ok: false })
  await click('检查更新')
  assert.match(document.body.textContent, /管理权限/)
  assert.deepEqual(manager.calls, [])
})

test('tag failures, invalid metadata, downgrades and a pending restart cannot trigger installation', async t => {
  const manager = pluginManager()
  const good = githubFixture()
  let github = () => new Response(null, { status: 403 })
  const { checks, click } = await renderSettings(t, { manager, github: (...args) => github(...args) })
  assert.deepEqual(checks, [firstTags])
  assert.match(document.body.textContent, /限制了访问/)
  github = () => Response.json([tag(nextVersion, '123abc')])
  await click('检查更新')
  assert.match(document.body.textContent, /无法确认/)
  github = (path, options) => path === manifest ? Response.json({ ...pkg, name: 'dsh-nudge' }) : good(path, options)
  await click('检查更新')
  assert.match(document.body.textContent, /信息不完整/)
  github = githubFixture('0.0.1', [tag(nextVersion)])
  await click('检查更新')
  assert.match(document.body.textContent, /版本不一致/)
  github = githubFixture('0.0.1')
  await click('检查更新')
  assert.match(document.body.textContent, /无需更新/)
  github = (path, options) => path === firstTags ? Response.json([tag(nextVersion, previous)]) :
    good(path.replace(previous, head), options)
  manager.bundle.version = nextVersion
  await click('检查更新')
  assert.match(document.body.textContent, /重启 DSH 后再检查/)
  assert.ok(!checks.includes('/git/ref/heads/main'))
  assert.deepEqual(manager.calls, [])
})

test('a failed installation reports the actual plugin manager recovery outcome', async t => {
  const manager = pluginManager('git+ssh://git@github.com/tayvey/dsh-wsl-bridge.git#' + previous)
  const outcome = { step: 'install', result: { application: 'failed' }, restore: { application: 'applied' } }
  manager.updateBundle = async () => ({ ok: true, value: outcome })
  const { click } = await renderSettings(t, { manager, github: githubFixture() })
  await click('更新至')
  assert.match(document.body.textContent, /已恢复旧版/)
  outcome.restore.application = 'failed'
  await click('检查更新')
  await click('更新至')
  assert.match(document.body.textContent, /未能恢复旧版/)
  assert.equal(document.querySelector('code').textContent, pinned)
})

test('a pending GitHub check does not block WSL and is aborted on plugin disposal', async t => {
  let signal
  const { click, dispose } = await renderSettings(t, { github: (_, options) => {
    signal = options.signal
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  } })
  assert.equal(signal.aborted, false)
  await click('浏览')
  assert.equal(document.querySelector('input').value, '/home/me')
  await act(async () => dispose())
  assert.equal(signal.aborted, true)
})
