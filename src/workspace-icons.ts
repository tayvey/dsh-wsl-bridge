import { matchWslPath } from './shared.js'

export interface WorkspaceSource {
  getSnapshot(): { items: readonly { workspaceId: string; path: string }[] }
  subscribe(listener: () => void): () => void
}

// DSH has a slot for session decorations, but renders the two workspace
// folder glyphs directly. Keep its row, hover chevron and active color intact.
export const remoteFolder = 'M20.5 10V8a2 2 0 0 0-2-2H11L8.5 3.5h-5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2H9M2 9.5h14M12 14h10l-3-3M22 19H12l3 3'
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${remoteFolder}" fill="none" stroke="black" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / contain no-repeat`

export function bindWorkspaceIcons(source: WorkspaceSource) {
  const style = document.createElement('style')
  style.dataset.dshWsl = 'folders'
  document.head.append(style)
  function update() {
    const ids = source.getSnapshot().items
      .filter(item => matchWslPath(item.path))
      .map(({ workspaceId }) => {
        const id = workspaceId.replace(/[^a-z0-9_-]/giu, c => '\\' + c.codePointAt(0)!.toString(16) + ' ')
        return `[data-row-key="workspace:${id}"]`
      })
    const folder = `[data-slot="sidebar.workspaces"] :is(${ids.join(',')}) > span > svg:is([data-icon="dsw-icon-folder-open-regular"],[data-icon="dsw-icon-folder-close-regular"])`
    const css = ids.length ? `${folder} { background: currentColor; mask: ${mask} } ${folder} > use { display: none }` : ''
    if (style.textContent !== css) style.textContent = css
  }
  const unsubscribe = source.subscribe(update)
  update()
  return () => { unsubscribe(); style.remove() }
}
