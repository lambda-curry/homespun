import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { Page } from '#/components/page.tsx'
import { ThemePicker } from '#/components/theme-picker.tsx'
import { Button } from '#/components/ui/button.tsx'
import { testNotification } from '#/functions/push.ts'
import { usePush, type PushState } from '#/lib/push.ts'

export const Route = createFileRoute('/_app/settings')({ component: Settings })

const root = getRouteApi('__root__')

function Settings() {
  const { timezone, release } = root.useLoaderData()
  return (
    <Page title="Settings">
      <div className="flex flex-col gap-10">
        <Section title="Appearance">
          <ThemePicker />
        </Section>
        <Section title="Notifications">
          <Notifications />
        </Section>
        <Section title="About">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Version</dt>
            <dd>{release === null ? 'Not deployed' : release.sha.slice(0, 7)}</dd>
            {release !== null && (
              <>
                <dt className="text-muted-foreground">Last change</dt>
                <dd>{release.subject}</dd>
              </>
            )}
            <dt className="text-muted-foreground">Timezone</dt>
            <dd>{timezone}</dd>
          </dl>
        </Section>
      </div>
    </Page>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}

const SAYS: Record<PushState, string> = {
  checking: 'Checking this device…',
  'install-first': 'Add this app to your home screen first: tap Share, then “Add to Home Screen”. Open it from there and come back to this page.',
  unsupported: 'This browser can’t show notifications from this app.',
  blocked: 'Notifications are turned off for this app in your device’s settings. Allow them there, then come back.',
  off: 'This device doesn’t get notifications yet.',
  on: 'This device gets notifications.',
}

function Notifications() {
  const { state, problem, enable, disable, endpoint } = usePush()
  const [told, setTold] = useState<string | null>(null)

  const test = async () => {
    setTold('Sending…')
    try {
      const { sent } = await testNotification({ data: { endpoint: (await endpoint()) ?? '' } })
      setTold(sent > 0 ? 'Sent. It should arrive in a moment.' : 'It could not be sent. Turn notifications off and on again.')
    } catch {
      setTold('It could not be sent. Check your connection and try again.')
    }
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-pretty text-muted-foreground" aria-live="polite">
        {told ?? SAYS[state]}
      </p>
      {problem !== null && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      {state === 'off' && <Button onClick={() => void enable()}>Turn on notifications</Button>}
      {state === 'on' && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void test()}>
            Send a test
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setTold(null)
              void disable()
            }}
          >
            Turn off
          </Button>
        </div>
      )}
    </div>
  )
}
