export const pluginId = 'dsh-wsl-bridge'
export const route = '/api/dsh-wsl-bridge/workspaces'

export type ConnectionStatus = { progress?: string; warning?: string }

export type Directory = {
  path: string
  home: string
  folders: string[]
  truncated: boolean
  ripgrep: boolean
  warning?: string
  sandbox: boolean
}

export type WorkspaceResult = { created: boolean; title: string; path: string; warning?: string }
