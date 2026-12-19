import { signal } from '@preact/signals'

export interface MenuItem { title: string; run: () => void; separator?: false }
export type MenuEntry = MenuItem | { separator: true }

/** The open right-click menu, drawn by <ContextMenu> in the app shell. */
export const contextMenu = signal<{ x: number; y: number; items: MenuEntry[] } | null>(null)
