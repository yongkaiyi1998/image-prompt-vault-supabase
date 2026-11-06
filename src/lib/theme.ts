export const THEME_KEY = 'ipv.theme.v1'
export const THEMES = [
  { id: 'editorial', label: '編輯室' },
  { id: 'pastel-lavender', label: '薰衣草' },
  { id: 'pastel-blush', label: '玫瑰粉' },
  { id: 'pastel-mint', label: '薄荷綠' },
] as const
export type Theme = typeof THEMES[number]['id']
export const validTheme = (value: unknown): Theme => THEMES.some(theme => theme.id === value) ? value as Theme : 'editorial'
let themeTimer: ReturnType<typeof setTimeout> | undefined
export function selectTheme(value: string) {
  const theme = validTheme(value)
  const root = document.documentElement
  root.classList.add('theme-transitioning')
  root.dataset.theme = theme
  clearTimeout(themeTimer)
  themeTimer = setTimeout(() => root.classList.remove('theme-transitioning'), 240)
  try { localStorage.setItem(THEME_KEY, theme) } catch { /* The selected theme still works for this page. */ }
}
