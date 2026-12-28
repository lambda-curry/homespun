---
name: design
description: Design and build the app's pages so they look made for this owner. Use for any new or changed page, for trying ideas as previews, for adding components, and for finding the right reference (shadcn, UI SDK, TanStack).
---

# Design

The starter looks plain on purpose: system fonts, undyed cloth and one indigo. Make it theirs.

## Order of work

1. **Say who opens this page, where, and what they need in five seconds.** One hand, in the kitchen, is a different page from a quiet evening at a desk. Start with the phone.
2. **Find something real to borrow from.** A paper planner, a seed packet, an app they already love. Take the arrangement, not the paint. Ask the owner what they like and why.
3. **Try it as a preview** (below), with believable made-up content, long names and an empty state. When looks are open, try ideas that differ in structure.
4. **Look at it,** 390 and 1280 wide, light and dark. Fix the worst thing, look again.
5. **Move it into the app** once the owner has chosen, and delete the losing previews.

## Previews

`src/previews/meal-plan.tsx` is the whole of `meal-plan.<domain>`. File names are lowercase words with dashes.

```tsx
export const title = 'Meal plan'
export default function MealPlan() { … }
```

In development it is at `http://meal-plan.localhost:5470`. The owner sees it at the real address after a deploy; it doesn't touch the rest of the app. A preview may import any component and call server functions, which use real data, so keep examples made up unless the owner should see their own. `bin/homespun previews` lists the addresses. `components` is taken: it is the gallery, `src/gallery.tsx`, and there is no other way to it. Add a component to the gallery when you add it to `src/components/`.

## The look

- **Colours are roles** in `src/styles/app.css`: `background`, `primary`, `muted-foreground` and so on, for light and dark together. Change the role, not the page. No raw colours in components.
- **Type:** `font-heading` and `font-sans` are set there too. To add a font, install its `@fontsource-variable/…` package and import it in `app.css`, so the app never calls a font server.
- **The logo** is `brand/logo.png`. To give the app its own, replace that file and run `npm run icons`, which makes every icon in `public/icons/` from it; `<Mark />` shows it on a page. It has to be square and opaque, drawn dark on light, with the drawing inside a middle circle of 80% because phones cut the corners off. A phone that already has the app keeps the old icon until the app is added again. The offline page and `theme-color` in `src/lib/theme.ts`, `src/routes/__root.tsx` and the manifest route repeat the background colour.
- `Page`, `EmptyState` and `Shell` give an ordinary page its frame. Leave them when the page deserves better.
- `src/nav.ts` is the menu: a sidebar on a computer, tabs under the thumb on a phone, five at most.

## What gives a machine away

A grid of identical cards. A dashboard of numbers nobody asked for. A headline that greets the owner. Purple gradients, glows, emoji for icons, a pill on everything. Text that explains the page instead of the page being clear. If a line could be in any app, cut it.

## Must hold

Tap targets of 44 px on a touch screen. Text at 4.5:1 against its background. Everything reachable by keyboard, with focus you can see. Labels on inputs, names on icon buttons. Loading, empty and error states. No sideways scrolling at 320 px. Motion that respects `prefers-reduced-motion`. Times in the owner's timezone, from `siteInfo`.

Render dates and random values the same on the server and in the browser: format with the configured timezone, and take "now" from a loader.

## References

Read the current page before you build; these change faster than memory.

- **shadcn/ui**, the components in `src/components/ui/`, on Base UI. `npx shadcn@latest docs dialog` prints current usage; `npx shadcn@latest add tabs` copies one in. They are ours after that, so edit them, and check the diff if you re-add one: `button.tsx` and `input.tsx` are larger here on touch screens. If a new one lacks a style, compare `src/styles/shadcn.css` with `tailwind.css` in the `shadcn` package.
- **UI SDK**, for behaviour shadcn has no part for: drag and drop, canvases, unusual pickers, gestures. Start at https://ui-sdk.dev/llms.txt, then its React page. It is young (0.1 beta), so pin the version and use it where it earns its place. `npx shadcn@latest add … --base ui-sdk` gives shadcn's look on top of it.
- **TanStack:** Start and Router come with their own skills for the installed version, in `node_modules/@tanstack/*/skills/`. Read those first. Then https://tanstack.com for Form, Table, Virtual or Query. None is installed: loaders and `router.invalidate()` go a long way. Add Table for a real data grid, Virtual for thousands of rows, Query for data that refreshes while the page is open.
- **Tailwind 4:** https://tailwindcss.com/docs. There is no config file; the theme is in `app.css`.
- **Icons:** `lucide-react`, https://lucide.dev/icons.
