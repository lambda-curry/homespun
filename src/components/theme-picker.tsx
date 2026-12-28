import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'
import { setTheme, useTheme, type Theme } from '#/lib/theme.ts'

const CHOICES = [
  { value: 'system', label: 'Automatic', icon: MonitorIcon },
  { value: 'light', label: 'Light', icon: SunIcon },
  { value: 'dark', label: 'Dark', icon: MoonIcon },
] as const satisfies readonly { value: Theme; label: string; icon: unknown }[]

export function ThemePicker() {
  const theme = useTheme()
  return (
    <fieldset className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
      <legend className="sr-only">Appearance</legend>
      {CHOICES.map(({ value, label, icon: Icon }) => (
        <label
          key={value}
          className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg text-sm font-medium text-muted-foreground transition-colors has-checked:bg-card has-checked:text-foreground has-checked:shadow-xs has-focus-visible:ring-3 has-focus-visible:ring-ring/50 dark:has-checked:bg-accent"
        >
          <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => setTheme(value)} className="sr-only" />
          <Icon className="size-4" aria-hidden />
          {label}
        </label>
      ))}
    </fieldset>
  )
}
