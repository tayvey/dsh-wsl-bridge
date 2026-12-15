import assert from 'node:assert/strict'
import test from 'node:test'
import { readPluginMeta } from '@deepseek-ai/dsh-app-boot'
import pkg from 'dsh-wsl-bridge/package.json' with { type: 'json' }

test('DSH resolves the workspace display names while retaining the package ID for updates', () => {
  assert.equal(pkg.name, 'dsh-wsl-bridge')
  const meta = readPluginMeta(pkg.name, import.meta.url)
  assert.equal(meta.error, undefined)
  assert.equal(meta.title.zh, 'WSL 2 工作区')
  assert.equal(meta.title.en, 'WSL 2 Workspaces')
  assert.ok(meta.description.zh && meta.description.en)
})
