import { build } from 'esbuild'
import { copyFile, readFile } from 'node:fs/promises'

const { name, version, dsh } = JSON.parse(await readFile('package.json', 'utf8'))

await build({
  entryPoints: ['src/index.ts', 'src/bootstrap.ts', 'src/catalog.ts', 'src/paths.ts', 'src/transport.ts', 'src/workspaces.ts', 'src/preview.ts', 'src/watch.ts', 'src/file-tools.ts', 'src/sessions.ts', 'src/shared.ts', 'src/terminal.ts'],
  outdir: 'lib', platform: 'node', format: 'esm', target: 'node24',
})
await copyFile('src/launch.sh', 'lib/launch.sh')

// DSH loads web plugins with its own shared React instance.
await build({
  entryPoints: ['src/client.tsx'], outfile: 'lib/client.js', bundle: true,
  platform: 'browser', target: 'es2022', format: 'cjs', external: dsh.client.external,
  define: { __PLUGIN_VERSION__: JSON.stringify(version) },
  banner: { js: 'window.__ModuleLoader__.load({ id: ' + JSON.stringify(name) +
    ', factory: (require) => { var module = { exports: {} }; var exports = module.exports;' },
  footer: { js: 'return module.exports; } });' },
})
