import * as React from 'react'
import { matchWslPath } from './shared.js'

interface WorkspaceItem { workspaceId: string; title: string; path: string }
export interface WorkspaceSource {
  getSnapshot(): { items: readonly WorkspaceItem[] }
  subscribe(listener: () => void): () => void
}

// The two strokes occupy disjoint parts of the mask. Keep DSH's current
// folder color (including hover/selection), with a separate cyan arrow layer.
export const remoteFolder = 'M20.5 9V8a2 2 0 0 0-2-2H11L8.5 3.5h-5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2H8M2 9h14'
export const arrows = 'M11.5 14H22l-3-3M22 19H11.5l3 3'
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-linecap="round" stroke-linejoin="round"><path d="${remoteFolder}" stroke-width="1.7"/><path d="${arrows}" stroke-width="2.2"/></svg>`
const mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / contain no-repeat`
const glyph = 'svg:is([data-icon="dsw-icon-folder-open-regular"],[data-icon="dsw-icon-folder-close-regular"])'
const marked = 'data-dsh-wsl-folder'
export const arrowStyle = 'body { --dsh-wsl-arrows: #0086b8 } body[data-ds-dark-theme] { --dsh-wsl-arrows: #26d3ff }'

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
    const folder = `[data-slot="sidebar.workspaces"] :is(${ids.join(',')}) > span > ${glyph}, [${marked}] ${glyph}`
    const css = ids.length ? `${folder} {
      background: linear-gradient(var(--dsh-wsl-arrows) 0 100%) right bottom / 59% 59% no-repeat, currentColor;
      mask: ${mask}
    }
    :is(${folder}) > use { display: none }
    ${arrowStyle}` : ''
    if (style.textContent !== css) style.textContent = css
  }
  const unsubscribe = source.subscribe(update)
  update()
  return () => { unsubscribe(); style.remove() }
}

interface PickerOwner {
  open: boolean
  anchorRef?: React.RefObject<HTMLElement | null>
  selectedId?: string
  onPick(id: string): void
  onClose(): void
}
export interface ConversationPickerProps extends PickerOwner {
  useWorkspaces<T>(select: (snapshot: ReturnType<WorkspaceSource['getSnapshot']>) => T): T
  renderFactorySlot(name: 'workspace.picker', props: PickerOwner, options: { fallback: null }): React.ReactNode
}

// The native picker portals its menu and omits IDs from the rendered rows.
// Duplicate titles have a full path tooltip, even when filtered by search.
function decorateMenu(items: readonly WorkspaceItem[], anchor?: HTMLElement | null) {
  const paths = new Set(items.filter(item => matchWslPath(item.path)).map(item => item.path))
  const titles = new Map<string, boolean>()
  for (const item of items) titles.set(item.title, !titles.has(item.title) && paths.has(item.path))
  let menu: Element | undefined
  function refresh() {
    if (!menu) return
    for (const row of menu.querySelectorAll('button[role="menuitem"]')) {
      if (!row.querySelector(glyph)) continue
      const path = row.querySelector('[title]')?.getAttribute('title')
      row.toggleAttribute(marked, path ? paths.has(path) : !!titles.get(row.textContent ?? ''))
    }
  }
  const rows = new window.MutationObserver(refresh)
  function attach() {
    if (menu?.isConnected) return
    rows.disconnect()
    const name = anchor?.style.getPropertyValue('anchor-name')
    menu = [...document.body.querySelectorAll<HTMLElement>(':scope > [data-menu-material]:not([aria-hidden])')]
      .find(element => name ? element.style.getPropertyValue('position-anchor') === name
        : element.querySelector('[data-icon="dsw-icon-plus-outline-regular"]'))
    if (!menu) return
    rows.observe(menu, { childList: true, subtree: true, characterData: true, attributeFilter: ['title'] })
    refresh()
  }
  // DSH portals the menu directly under body. Avoid observing chat history.
  const portal = new window.MutationObserver(attach)
  portal.observe(document.body, { childList: true })
  attach()
  return () => {
    portal.disconnect()
    rows.disconnect()
    for (const row of menu?.querySelectorAll(`[${marked}]`) ?? []) row.removeAttribute(marked)
  }
}

export function ConversationPicker({ open, anchorRef, selectedId, onPick, onClose, useWorkspaces, renderFactorySlot }: ConversationPickerProps) {
  const items = useWorkspaces(snapshot => snapshot.items)
  const remote = items.some(item => item.workspaceId === selectedId && matchWslPath(item.path))
  React.useLayoutEffect(() => {
    const button = anchorRef?.current
    if (!remote || !button) return
    button.setAttribute(marked, '')
    return () => button.removeAttribute(marked)
  }, [anchorRef, remote])
  React.useLayoutEffect(() => {
    if (open && items.some(item => matchWslPath(item.path))) return decorateMenu(items, anchorRef?.current)
  }, [open, items, anchorRef])
  return renderFactorySlot('workspace.picker', { open, anchorRef, selectedId, onPick, onClose }, { fallback: null })
}
