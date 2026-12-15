// Provided by the desktop client's module loader.
declare module '@deepseek-ai/dsh-client-ui-primitives/client' {
  import type { ButtonHTMLAttributes, ComponentType, ReactNode } from 'react'
  export const Modal: ComponentType<{
    open: boolean
    onClose: () => void
    title: string
    closeLabel: string
    className?: string
    contentClassName?: string
    children: ReactNode
    footer?: ReactNode
  }>
  export const Button: ComponentType<ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'outline' | 'ghost'
    size?: 'sm' | 'md'
  }>
  export const IconFolderCloseRegular: ComponentType<{ size?: number }>
}
