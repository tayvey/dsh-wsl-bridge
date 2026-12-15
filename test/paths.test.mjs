import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeWsl, linuxPath, parseDistributions, sameTarget, uncPath, wslTarget } from '../lib/paths.js'
import { launchArgs } from '../lib/transport.js'

test('localized verbose output admits WSL 2 only in UTF-16 and UTF-8', () => {
  const rows = '\ufeff  NAME             STATE           VERSION\r\n* archlinux        Running         2\r\n  Ubuntu 旧版      已停止          1\r\n  Dev Box          正在运行        2\r\n'
  for (const encoding of ['utf16le', 'utf8']) {
    assert.deepEqual(parseDistributions(decodeWsl(Buffer.from(rows, encoding))), ['archlinux', 'Dev Box'])
  }
  assert.deepEqual(parseDistributions('WSL is not installed.\r\n  Invalid/name   Running    2'), [])
})

test('both WSL aliases preserve POSIX case, Unicode and shell metacharacters', () => {
  const target = { distro: 'Dev Box', cwd: "/home/Me/项目 '$(x) &" }
  const path = uncPath(target)
  assert.equal(path, "\\\\wsl.localhost\\Dev Box\\home\\Me\\项目 '$(x) &")
  assert.deepEqual(wslTarget(path), target)
  assert.deepEqual(wslTarget(path.replace('wsl.localhost', 'WSL$')), target)
  assert.deepEqual(wslTarget('\\\\?\\UNC\\' + path.slice(2)), target)
  assert.equal(wslTarget('//wsl.localhost/Dev Box').cwd, '/')
  assert.equal(sameTarget(target, { ...target, distro: 'DEV BOX' }), true)
  assert.equal(sameTarget(target, { ...target, cwd: target.cwd.toLowerCase() }), false)
  assert.equal(linuxPath('/a//b/../c/'), '/a/c')
  for (const path of ['C:\\project', '/home/me', '\\\\server\\share\\project', '//wsl.localhost.fake/x']) {
    assert.equal(wslTarget(path), undefined)
  }
})

test('Windows-only and unrepresentable paths do not enter a Linux call', () => {
  for (const value of ['~/demo', 'demo', 'C:\\home', '/abc\\x', '/x\0y', '/x:y']) {
    assert.throws(() => linuxPath(value))
  }
  for (const distro of ['..', 'x\\share', '-d', '', 'a/b']) {
    assert.throws(() => uncPath({ distro, cwd: '/home' }))
  }
})

test('launch passes the distro as a single argument and never interpolates it into a shell', () => {
  const name = 'Dev $(false) & wsl'
  const args = launchArgs(name, 'launch', 1024)
  assert.deepEqual(args.slice(0, 5), ['--distribution', name, '--cd', '~', '--exec'])
  assert(!args.slice(2).join(' ').includes(name))
  assert.deepEqual(args.slice(-2), ['launch', '1024'])
})
