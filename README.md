<img src="public/icons/icon-192.png" width="96" alt="The Homespun logo: a sleeping cat, curled into a ball" />

# Homespun

A starting point for software made for one person.

Homespun is a small private app that lives on a computer you own and that stays on, a Mac or a Linux machine. You open it on your phone like any other app. There is nothing in it yet. You tell a coding agent what you need, and it builds it here: a garden journal, the family's recipes, whatever you keep in a notes app now and wish worked better.

It is meant to be set up and looked after by an agent, with you deciding what it does.

## Start

On the computer that will stay on, get a copy and open the folder with your coding agent:

```sh
git clone https://github.com/lambda-curry/homespun.git
```

Then say:

> Set this up for me. Read AGENTS.md first.

It will ask what to call your app, which computer to use and what web address you would like. You will sign in to a few things yourself, such as GitHub and Tailscale. Everything else is its job.

## What you get

- **An app on your phone and computer**, with light and dark, that you can add to your home screen.
- **Private by design.** Only devices you allow through [Tailscale](https://tailscale.com) can open it. It isn't on the public internet, and there is no account to make. Anyone you let in can see and change everything.
- **Your data on your own computer**: one database file and a folder of your pictures and videos.
- **Reminders and notifications**, once or repeating.
- **A safe way to change it.** New versions are tried on a copy of your data first, and your agent can go back to the version before.
- **Previews.** Your agent can show you an idea at its own address before it becomes part of the app.

## What to know

- The computer has to be on for the app to work. There is no offline copy on your phone.
- Backups are made when you or your agent ask. **Keep a copy somewhere other than that computer.** Ask your agent to set that up.
- Your own app should be a separate private copy of this project. Nothing about you belongs in the starter.

## For the curious

One Node process, SQLite with Drizzle, TanStack Start, Tailwind and shadcn, with Caddy and Tailscale in front. [AGENTS.md](AGENTS.md) is the short guide agents follow, and [skills](skills) holds the details.

```sh
npm ci
npm run dev        # http://localhost:5470
```

## License

[MIT](LICENSE), copyright 2026 Lambda Curry. Parts that come from others keep their own notices, in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
