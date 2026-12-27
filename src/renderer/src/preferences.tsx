import { Icon } from './Icon'

/** How the app looks. Kept in the browser, for all projects. */
export interface Preferences {
  theme: 'system' | 'light' | 'dark'
  /** Of buttons and marks. The values are in styles.css. */
  color: 'wine' | 'green' | 'blue' | 'purple' | 'gray'
  /** Of the draft, in pixels. */
  size: number
  /** Both only in focus mode. */
  fade: boolean
  center: boolean
  /** The tour was shown. */
  toured: boolean
}

export interface PreferenceProps {
  preferences: Preferences
  onPreferences(preferences: Preferences): void
}

const DEFAULTS: Preferences = { theme: 'system', color: 'wine', size: 18, fade: true, center: true, toured: false }

export function readPreferences(): Preferences {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('preferences') ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

export function savePreferences(preferences: Preferences) {
  localStorage.setItem('preferences', JSON.stringify(preferences))
  const { dataset, style } = document.documentElement
  dataset.theme = preferences.theme
  dataset.color = preferences.color
  style.setProperty('--draft-size', `${preferences.size}px`)
}

const MOON = 'M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5Z'
const SUN = 'M5.5 8a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M8 1.5V3M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1'

/** `small` is for the narrow side bar. */
export function ThemeButton({ preferences, onPreferences, small }: PreferenceProps & { small?: boolean }) {
  const isDark =
    preferences.theme === 'dark' || (preferences.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  const name = isDark ? 'Light mode' : 'Dark mode'
  return (
    <button title={small ? name : undefined} onClick={() => onPreferences({ ...preferences, theme: isDark ? 'light' : 'dark' })}>
      {small && <Icon path={isDark ? SUN : MOON} />}
      {small ? name.split(' ')[0] : name}
    </button>
  )
}
