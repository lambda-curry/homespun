import { useSyncExternalStore } from 'react'

export type Theme = 'system' | 'light' | 'dark'
const KEY = 'theme'

/** Runs in the page's head, before anything is painted, so a dark page never flashes white. */
export const THEME_SCRIPT = `(()=>{const m=matchMedia('(prefers-color-scheme: dark)');const a=()=>{let t=null;try{t=localStorage.getItem('${KEY}')}catch{}const d=t==='dark'||(t!=='light'&&m.matches);document.documentElement.classList.toggle('dark',d);document.querySelector('meta[name=theme-color]')?.setAttribute('content',d?'#10141f':'#f8fafb')};a();m.addEventListener('change',a);addEventListener('storage',a);addEventListener('themechange',a)})()`

const read = (): Theme => {
  try {
    const kept = localStorage.getItem(KEY)
    return kept === 'light' || kept === 'dark' ? kept : 'system'
  } catch {
    return 'system'
  }
}

export function setTheme(theme: Theme): void {
  try {
    if (theme === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, theme)
  } catch {
    // Private windows may refuse storage; the system's choice stands.
  }
  dispatchEvent(new Event('themechange'))
}

const subscribe = (changed: () => void) => {
  for (const name of ['themechange', 'storage']) addEventListener(name, changed)
  return () => {
    for (const name of ['themechange', 'storage']) removeEventListener(name, changed)
  }
}

export const useTheme = (): Theme => useSyncExternalStore(subscribe, read, () => 'system')
