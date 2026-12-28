// Every shared component, in use, at `components.<domain>`. Add one here when you add one to src/components.

import { EllipsisIcon, ImageIcon, InfoIcon, PlusIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { EmptyState } from '#/components/empty-state.tsx'
import { Mark } from '#/components/mark.tsx'
import { ThemePicker } from '#/components/theme-picker.tsx'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert.tsx'
import { Badge } from '#/components/ui/badge.tsx'
import { Button } from '#/components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '#/components/ui/card.tsx'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '#/components/ui/dialog.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '#/components/ui/dropdown-menu.tsx'
import { Input } from '#/components/ui/input.tsx'
import { Label } from '#/components/ui/label.tsx'
import { Separator } from '#/components/ui/separator.tsx'
import { Skeleton } from '#/components/ui/skeleton.tsx'
import { Switch } from '#/components/ui/switch.tsx'
import { Textarea } from '#/components/ui/textarea.tsx'

const ROLES = [
  ['background', 'bg-background'],
  ['card', 'bg-card'],
  ['muted', 'bg-muted'],
  ['secondary', 'bg-secondary'],
  ['accent', 'bg-accent'],
  ['primary', 'bg-primary'],
  ['destructive', 'bg-destructive'],
  ['foreground', 'bg-foreground'],
] as const

export default function Gallery() {
  return (
    <main className="mx-auto max-w-4xl px-4 pt-[max(2.5rem,env(safe-area-inset-top))] pb-20 sm:px-8">
      <header className="mb-10 flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-center gap-3">
          <Mark className="size-8 text-primary" />
          <h1 className="text-3xl font-semibold tracking-tight">Components</h1>
        </div>
        <div className="w-full sm:w-80">
          <ThemePicker />
        </div>
      </header>

      <Row title="Colour" note="Roles from src/styles/app.css.">
        <div className="grid w-full grid-cols-4 gap-3 sm:grid-cols-8">
          {ROLES.map(([name, fill]) => (
            <div key={name} className="text-xs text-muted-foreground">
              <div className={`mb-1.5 h-12 rounded-lg border ${fill}`} />
              <span className="break-words">{name}</span>
            </div>
          ))}
        </div>
      </Row>

      <Row title="Type">
        <div className="space-y-2">
          <p className="font-heading text-3xl font-semibold tracking-tight">A page title</p>
          <p className="font-heading text-lg font-semibold">A section title</p>
          <p>Ordinary text, at a size that reads well on a phone.</p>
          <p className="text-sm text-muted-foreground">Quieter detail, under or beside it.</p>
        </div>
      </Row>

      <Row title="Button" note="One main button on a page.">
        <Button>
          <PlusIcon data-icon="inline-start" /> Main
        </Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="outline">Outline</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="destructive">Delete</Button>
        <Button disabled>Disabled</Button>
      </Row>

      <Row title="Form">
        <div className="grid w-full max-w-sm gap-4">
          <div className="grid gap-2">
            <Label htmlFor="g-name">Name</Label>
            <Input id="g-name" placeholder="What is it called?" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="g-wrong">With a problem</Label>
            <Input id="g-wrong" aria-invalid aria-describedby="g-wrong-why" defaultValue="tomorrowish" />
            <p id="g-wrong-why" className="text-sm text-destructive">
              Give a date, such as 3 March.
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="g-notes">Notes</Label>
            <Textarea id="g-notes" />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="g-switch">Remind me</Label>
            <Switch id="g-switch" defaultChecked />
          </div>
        </div>
      </Row>

      <Row title="Card and badge">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle>One thing among several</CardTitle>
            <CardDescription>Use a card for an item in a set, not to box every section.</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Badge>New</Badge>
            <Badge variant="secondary">Weekly</Badge>
            <Badge variant="outline">Shared</Badge>
          </CardContent>
          <CardFooter>
            <Button variant="outline" size="sm">
              Open
            </Button>
          </CardFooter>
        </Card>
      </Row>

      <Row title="Dialog and menu">
        <Dialog>
          <DialogTrigger render={<Button variant="outline" />}>Open a dialog</DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete this note?</DialogTitle>
              <DialogDescription>It can only be brought back from a backup.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Keep it</DialogClose>
              <DialogClose render={<Button variant="destructive" />}>Delete note</DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More" />}>
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Rename</DropdownMenuItem>
            <DropdownMenuItem>Share</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Row>

      <Row title="Messages">
        <Alert>
          <InfoIcon />
          <AlertTitle>Saved on this device only</AlertTitle>
          <AlertDescription>It will be sent when you are back online.</AlertDescription>
        </Alert>
      </Row>

      <Row title="Waiting and empty">
        <div className="grid w-full gap-6 sm:grid-cols-2">
          <div className="space-y-3" aria-label="Loading" role="status">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
          <EmptyState icon={<ImageIcon />} title="No pictures yet" action={<Button size="sm">Add a picture</Button>}>
            Pictures you add are kept on your own computer.
          </EmptyState>
        </div>
      </Row>
    </main>
  )
}

function Row({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section>
      <Separator className="my-8" />
      <div className="grid gap-4 md:grid-cols-[11rem_1fr]">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {note !== undefined && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-3">{children}</div>
      </div>
    </section>
  )
}
