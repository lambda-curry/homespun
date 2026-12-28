---
name: setup
description: Set up a new Homespun app on an always-on Mac or Linux computer, from a copy of the starter to a private domain on the owner's phone. Use for a first install, a move to another computer, or when the domain, HTTPS or Tailscale side needs work.
---

# Setup

You do this for the owner. They only sign in where a person must: GitHub, Tailscale, the DNS provider, their phone. Each stage ends with a check; don't go on until it passes.

Ask first: what to call the app, which computer stays on, which domain to use (a subdomain such as `home.example.com` is fine), and who should be able to open it.

## 1. A private copy

The owner's app is its own private repository, not a branch or a GitHub fork of the starter: a fork of a public repository is public. If you are already in a fresh clone, skip the first line.

```sh
git clone https://github.com/lambda-curry/homespun.git my-app && cd my-app
git remote rename origin starter
gh repo create <owner>/<name> --private --source=. --remote=origin --push
gh repo view <owner>/<name> --json visibility     # must say PRIVATE
```

In `package.json` set `name` and `homespun.instance` to a short name of its own. The instance decides the data folder (`~/.homespun/<instance>`) and the service's name, so **don't change it once there is data**. Commit.

## 2. The app on this computer

Needs Node 24 or newer, installed so that `node` has a steady path (Homebrew, or the system's package). `ffmpeg` is optional: it makes video posters and opens iPhone HEIC pictures.

```sh
npm ci
bin/homespun init --name "Our House" --timezone America/New_York
bin/homespun deploy
bin/homespun status          # service: running, healthy
```

Port 4170 taken? `bin/homespun config port 4180` before deploying.

The app must come back after a restart without anyone signing in:

- **Mac:** it starts when the account signs in, so turn on automatic sign-in (System Settings › Users & Groups). FileVault prevents that; if the owner wants FileVault, someone must sign in after each restart. Then: `sudo pmset -a sleep 0 autorestart 1`.
- **Linux:** `sudo loginctl enable-linger $USER`.

Check by restarting the computer, with the owner's go-ahead, and running `status` again.

## 3. A private domain

How it fits: public DNS gives the name a Tailscale address that only the owner's devices can reach. Tailscale passes the connection to Caddy on this computer, Caddy holds the certificate, and the app listens on this computer alone.

1. **Tailscale** on this computer and on each of the owner's devices, same tailnet. `tailscale ip -4` is this computer's address.
2. **DNS:** first `dig +short NS example.com`, on the domain itself: it names the provider to use, and no answer means a typo or a domain nobody has registered. Then two A records with that address, `home.example.com` and `*.home.example.com`, both needed: a wildcard for `*.example.com` stops covering previews once `home` exists. On Cloudflare set them to "DNS only". **The domain may already run a website or email. Add these two and touch nothing else.**
3. **A DNS token** that can edit that one zone (Cloudflare: Zone › Zone › Read and Zone › DNS › Edit, that zone only). The certificate is proved through DNS, because nothing here is reachable from the internet. It can change every record in the zone, so if a shop or email depends on the domain, tell the owner, or use another domain. The owner makes it; put it in `~/.homespun/<instance>/dns-token` with mode 600, never in Git or chat.
4. **Caddy with your DNS provider built in.** The usual package lacks it. Download from `caddyserver.com/download` with `caddy-dns/<provider>` ticked, or build with `xcaddy`. Keep it at a steady path such as `/usr/local/bin/caddy`.

**Does this computer already serve something?** See `tailscale serve status`. If port 443 is taken, above all by a public Funnel, leave it and give the app a port of its own:

```sh
bin/homespun config httpsPort 9443         # the address is https://home.example.com:9443
```

Ports 8443 and 10000 are refused, because Funnel could make them public; any other never can be. Decide this before the app goes on a phone: a new port is a new address, to be added and allowed notifications again. If it is this computer's own private Caddy that has 443, add the site block from `homespun network` to it instead.

Never run `tailscale serve` on a port that is in use, which replaces what is there, or `tailscale serve reset`, which ends everything. To undo only this app: `bin/homespun network stop`, then `tailscale serve --tcp=9443 off`.

Decide [who may open it](#who-may-open-it) before the next step. Then:

```sh
bin/homespun config domain home.example.com && bin/homespun service restart
bin/homespun network                       # everything below, filled in, to read first
bin/homespun network start --caddy /usr/local/bin/caddy
# now the `tailscale serve` line it printed
bin/homespun network check                 # every line ok
```

Other DNS providers: `--dns <provider>`; some want more than a token, so compare with the provider's page at github.com/caddy-dns.

**Never use `tailscale funnel`.** It would put an app with no login on the internet.

A new name can take minutes to appear. Some home routers drop public names that point at private addresses ("DNS rebinding protection"): if it works on mobile data and not at home, allow the domain in the router, or set Tailscale's DNS to a public resolver.

### Who may open it

There is no login: anyone Tailscale lets through can use the whole app. By default that is every device in the tailnet. If other people or shared machines are in it, limit it, before the app is served.

**With the app's own list.** Nothing else in the tailnet changes:

```sh
bin/homespun config allow owner@example.com,name@github
```

At every request Caddy asks the app, and the app asks Tailscale whose device is calling. Only a person on the list gets in; a tagged device, an unknown one, or no answer from Tailscale is refused. `network start` and `network` then print a `tailscale serve` line with `--proxy-protocol=2`, which this needs.

- **Never guess an account name.** With the person's device on, find its address in `tailscale status` and run `bin/homespun network who 100.x.y.z`. Anyone turned away is named in `logs/app.log`.
- `npm run build && npm run gate-check -- /path/to/caddy` tries the gate, and the ways round it, without touching anything live. Afterwards, also open the real address from a device that is not on the list, and see it refused.
- It guards the way in through Tailscale. Someone who can run programs on this computer is past it.
- After going back to a version from before this list existed, nobody gets in until you deploy again.

`network start` never writes over a Caddyfile that someone made or changed, since that may be what keeps the app private. `--keep` runs it as it is.

**Or in the Tailscale policy file,** which also hides the app from everyone else:

```json
{
  "hosts": { "homespun": "100.x.y.z" },
  "grants": [{ "src": ["owner@example.com"], "dst": ["homespun"], "ip": ["tcp:443"] }]
}
```

`bin/homespun network` prints it with the right port.

Rules only add access, so this does nothing until the default "allow everything" rule is narrowed. **That can cut off things that have nothing to do with this app.** Don't tag a computer that does other work: a tag takes it out of its user's own rules, SSH among them. Read the whole policy, use the preview in the admin console, and show the owner before saving. For one more person, share the machine or invite them, and add them to `src`.

## 4. On the phone

Install Tailscale and sign in. Open `https://home.example.com`. On an iPhone: Share › Add to Home Screen, then open it from there; notifications only work from the installed app. In the app: Settings › Turn on notifications › Send a test.

## 5. Before you leave

Make a first backup and get a copy off this computer, see the operations skill. Then `bin/homespun status`, and tell the owner in two sentences where their app is and what to do if it doesn't open (check Tailscale is on; then ask their agent).

## Moving to another computer

Stop the old one first with `bin/homespun service uninstall`, or both will send reminders, and take a backup there. On the new computer clone the app's repository, `npm ci`, and **skip `init`**: `bin/homespun restore <file> --yes` brings the settings along, but only where there are none yet. Check them with `bin/homespun config`, then `deploy`. Do stage 3 again for the new address; the DNS token and Caddy are not in the backup.
