import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createRoot } from 'react-dom/client'
import React, { act } from 'react'
import pkg from '../package.json' with { type: 'json' }

const api = 'https://api.github.com/repos/tayvey/dsh-wsl-bridge'

const flows = ['sidebar.workspaces.directoryFlow', 'conversation.hero.workspace.directoryFlow', 'workspace.picker.directoryFlow']
const primitives = {
  Modal: ({ title, children, footer, onClose }) => React.createElement('div', { role: 'dialog', 'aria-label': title },
    React.createElement('button', { onClick: onClose }, '关闭'), children, footer),
  IconFolderCloseRegular: () => React.createElement('svg'),
  Button: ({ size, variant, ...props }) => React.createElement('button', props),
}

async function renderSettings(t, { github = () => new Response(null, { status: 404 }), manager, workspace, access = true } = {}) {
  const dom = new JSDOM('<main></main>', { url: 'https://example.test/desktop/' })
  const { window } = dom
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(window.document.querySelector('main'))
  const disposers = []
  const dispose = () => { while (disposers.length) disposers.pop()() }
  const subscribers = new Set()
  let items = []
  const setWorkspaces = rows => {
    items = rows
    for (const update of subscribers) update()
  }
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
      const plugin = factory(name => {
        if (name === 'react') return React
        assert.equal(name, '@deepseek-ai/dsh-client-ui-primitives/client')
        return primitives
      })
      plugin.apply({
        get(name) { assert.equal(name, 'remote.pluginManager'); return manager },
        effect(start) { disposers.push(start()) },
        remoteAccess: {
          whenAccess(action, mount) {
            assert.equal(action, 'directoryPicker/pick')
            if (access) disposers.push(...mount())
          },
        },
        workspaces: { list: {
          getSnapshot: () => ({ items }),
          subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener) },
        } },
        slots: {
          inject: (_, mount) => mount(),
          register: ({ name, priority }, component) => {
            if (flows.includes(name)) assert(priority < 0)
            entries[name] = component
            return () => { delete entries[name] }
          },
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
    requests.push(body ?? 'list')
    if (!body) return Response.json({ distros: ['Arch', 'Ubuntu'] })
    if (workspace) return workspace(body, options.signal)
    if (body.op === 'pick') return Response.json({ path: '\\\\wsl.localhost\\Arch\\home\\me\\demo' })
    assert.equal(body.op, 'browse')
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
  const picked = []
  const owner = {
    open: true, busy: false, onPicked: path => picked.push(path), onCancel: () => picked.push(null),
    onError: assert.fail,
    renderFactorySlot(name, props, options) {
      assert.equal(name, window.__DSH_DIRECTORY_PICKER__ ? 'directory.browser.native' : 'directory.browser')
      assert.deepEqual(options, { fallback: null })
      const { renderFactorySlot, ...expected } = owner
      assert.deepEqual(props, expected)
      return 'native picker'
    },
  }
  const flow = (name = flows[0], props = {}) => act(async () =>
    root.render(React.createElement(entries[name], { ...owner, ...props })))
  const openWsl = async () => { await flow(); await click('WSL 2 工作区') }
  return { root, requests, checks, click, open, dispose, flow, openWsl, picked, entries, setWorkspaces, subscribers }
}

test('all native workspace entry points can delegate to the original picker without probing WSL', async t => {
  const { requests, flow, click, picked } = await renderSettings(t)
  assert.equal(document.querySelector('input'), null)
  window.__DSH_DIRECTORY_PICKER__ = { pick() {} }
  for (const name of flows) {
    await flow(name)
    assert.equal(document.querySelector('[role=dialog]').ariaLabel, '添加工作区')
    await click('本机文件夹')
    assert.equal(document.body.textContent, 'native picker')
    await flow(name, { open: false })
    assert.equal(document.body.textContent, '')
  }
  delete window.__DSH_DIRECTORY_PICKER__
  await flow()
  await click('本机文件夹')
  assert.equal(document.body.textContent, 'native picker')
  await flow(flows[0], { open: false })
  await flow()
  await click('关闭')
  assert.deepEqual(picked, [null])
  assert.deepEqual(requests, [])
})

test('the native conversation picker keeps its callbacks and marks the selected ID and filtered rows by path', async t => {
  const { entries, root, setWorkspaces } = await renderSettings(t)
  const items = [
    { workspaceId: 'a', title: 'demo', path: '//wsl$/Arch/home/demo' },
    { workspaceId: 'b', title: 'demo', path: 'D:/demo' },
    { workspaceId: 'c', title: 'unique', path: '//wsl.localhost/Arch/tmp' },
  ]
  setWorkspaces(items)
  const anchor = document.createElement('button')
  const menu = document.createElement('div')
  menu.dataset.menuMaterial = 'translucent'
  const row = (title, path) => '<button role="menuitem"><span><svg data-icon="dsw-icon-folder-close-regular"></svg></span>' +
    (path ? '<span title="' + path + '">' + title + ' suffix</span>' : title) + '</button>'
  const add = '<button role="menuitem"><svg data-icon="dsw-icon-plus-outline-regular"></svg></button>'
  menu.innerHTML = row('demo', items[0].path) + row('demo', items[1].path) + row('unique') + add
  document.body.append(anchor, menu)
  const owner = { open: true, selectedId: 'a', anchorRef: { current: anchor }, onPick() {}, onClose() {} }
  const render = () => act(async () => root.render(React.createElement(entries['conversation.hero.workspace'], {
    ...owner, useWorkspaces: select => select({ items }),
    renderFactorySlot(name, input) {
      assert.equal(name, 'workspace.picker')
      assert.deepEqual(input, owner)
      return null
    },
  })))
  await render()
  const marked = element => element.hasAttribute('data-dsh-wsl-folder')
  assert(marked(anchor))
  assert.deepEqual([...menu.children].map(marked), [true, false, true, false])
  menu.innerHTML = row('demo', items[1].path) + row('unique') + add
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual([...menu.children].map(marked), [false, true, false])
  owner.open = false
  owner.selectedId = 'b'
  await render()
  assert(!document.querySelector('[data-dsh-wsl-folder]'))
})

test('without directory picker access the plugin leaves all directory flows alone', async t => {
  const { entries } = await renderSettings(t, { access: false })
  assert.deepEqual(Object.keys(entries).sort(), ['settings.section', 'settings.section.icon'])
})

test('remote icons track workspace IDs, keep native folder and hover controls intact, and unload', async t => {
  const { setWorkspaces, dispose, subscribers } = await renderSettings(t)
  const style = document.querySelector('style[data-dsh-wsl="folders"]')
  const row = (id, icon) => '<div data-row-key="workspace:' + id + '"><span><svg data-icon="dsw-icon-' +
    icon + '-regular"><use /></svg></span><span><svg data-icon="dsw-icon-triangle-right-fill-regular" /></span></div>'
  const sidebar = document.createElement('aside')
  sidebar.dataset.slot = 'sidebar.workspaces'
  sidebar.innerHTML = row('linux', 'folder-open') + row('pc', 'folder-close') + row('other', 'folder-close')
  document.body.append(sidebar)
  const linux = { workspaceId: 'linux', title: 'app', path: '//wsl.localhost/Arch/home/me/app' }
  const pc = { workspaceId: 'pc', title: 'app', path: 'D:\\app' }
  const other = { workspaceId: 'other', title: 'renamed', path: '\\\\?\\UNC\\wsl$\\Ubuntu\\tmp' }
  setWorkspaces([linux, pc, other])
  const matching = () => [...document.querySelectorAll(style.sheet.cssRules[0].selectorText)]
    .map(icon => icon.closest('[data-row-key]').dataset.rowKey)
  assert.deepEqual(matching(), ['workspace:linux', 'workspace:other'])
  setWorkspaces([pc, other])
  assert.deepEqual(matching(), ['workspace:other'])
  setWorkspaces([pc])
  assert.equal(style.textContent, '')
  dispose()
  assert.equal(subscribers.size, 0)
  assert.equal(style.isConnected, false)
})

test('going back cancels pending requests and a withdrawn picker ignores a late selection', async t => {
  const signals = []
  const pending = Promise.withResolvers()
  const { flow, openWsl, click, picked } = await renderSettings(t, { workspace(body, signal) {
    signals.push(signal)
    return pending.promise
  } })
  await openWsl()
  await click('浏览')
  await click('返回')
  assert(signals[0].aborted)
  await click('WSL 2 工作区')
  await click('添加工作区')
  await flow(flows[0], { open: false })
  assert(signals[1].aborted)
  await act(async () => pending.resolve(Response.json({ path: '//wsl$/Arch/tmp' })))
  assert.deepEqual(picked, [])
})

test('a slow first connection shows per-distro progress, supports cancellation and can be retried', async t => {
  let pending
  const { click, requests, openWsl, picked } = await renderSettings(t, { workspace(body, signal) {
    if (body.op === 'status') return Response.json({ progress: '正在下载 Node.js · 10 / 56 MB' })
    if (pending) return Response.json({ path: '//wsl$/Arch/tmp', warning: '无法下载 ripgrep。' })
    pending = signal
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  } })
  await openWsl()
  await click('浏览')
  await act(async () => new Promise(resolve => setTimeout(resolve, 600)))
  assert.deepEqual(requests.at(-1), { op: 'status', distro: 'Arch' })
  assert.match(document.body.textContent, /10 \/ 56 MB/)
  await click('取消')
  assert.equal(pending.aborted, true)
  assert.doesNotMatch(document.body.textContent, /正在下载/)
  await click('添加工作区')
  assert.deepEqual(picked, [])
  assert.match(document.body.textContent, /无法下载 ripgrep/)
  await click('继续添加')
  assert.deepEqual(picked, ['//wsl$/Arch/tmp'])
})

test('an unavailable update repository does not prevent browsing, adding or switching distros', async t => {
  const { requests, checks, click, openWsl, picked } = await renderSettings(t)
  assert.deepEqual(checks, ['/tags?per_page=100&page=1'])
  assert.match(document.body.textContent, /GitHub 404/)
  assert.deepEqual(requests, [])
  await openWsl()
  await click('浏览')
  await click('demo')
  assert.equal(window.document.querySelector('input').value, '/home/me/demo')
  await click('添加工作区')
  assert.deepEqual(requests.at(-1), { op: 'pick', distro: 'Arch', path: '/home/me/demo' })
  assert.deepEqual(picked, ['\\\\wsl.localhost\\Arch\\home\\me\\demo'])
  await act(async () => {
    const select = window.document.querySelector('select')
    select.value = 'Ubuntu'
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  assert.equal(window.document.querySelector('input').value, '~')
  assert.equal(document.querySelector('.dsh-wsl-list'), null)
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
  const { click, dispose, openWsl } = await renderSettings(t, { github: (_, options) => {
    signal = options.signal
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  } })
  assert.equal(signal.aborted, false)
  await openWsl()
  await click('浏览')
  assert.equal(document.querySelector('input').value, '/home/me')
  await act(async () => dispose())
  assert.equal(signal.aborted, true)
})
