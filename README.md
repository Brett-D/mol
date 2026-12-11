<p align="center"><img src="docs/mol-logo.png" width="180" alt="MOL - Max On Line"></p>

# MOL Instant Messenger (Max On Line)

A private, **end-to-end encrypted** instant messenger for a group of friends, in the style of the
classic early-2000s messengers on Windows XP. It's a plain web page: nothing to install, works on
Windows, Mac, Android and iPhone.

| Windows XP desktop | MOL Messenger (phone) |
| --- | --- |
| ![XP desktop with an IM window](docs/screenshots/xp-desktop-im.png) | ![Phone IM](docs/screenshots/messenger-im.png) |

## Features

- **Two modes, your choice per device.** On first visit MOL asks how you want to use it:
  - **Windows XP desktop**: a simulated desktop with the MOL icon, Start menu, taskbar, tray clock,
    balloon pop-ups and draggable, resizable windows.
  - **MOL Messenger**: the same XP skin, sized for fingers. Full-screen screens, bottom tabs
    (Buddies / Chats / Away / Me), swipe-right to go back, long-press menus.
  - Switch any time: Start menu or *My MOL* menu → "Switch to MOL Messenger", or Me → "Switch to Windows XP desktop".
- **Right-click menus** all over the XP desktop (long-press on touch screens):
  - Desktop: Arrange Icons, Refresh, New ▸, Properties.
  - Desktop icons: Open, Rename, Properties.
  - Buddies: Send IM, Send File, Get Info, Invite, Warn, Block, Add/Move to group, Remove.
  - IM and room transcripts: Copy, Select All, Get Info, Warn, Block.
  - Taskbar buttons: Restore, Minimize, Maximize, Close.
  - Tray icon: Buddy List, Away, Sign Off.
- **One shared desktop wallpaper.** Everyone in XP mode sees the same wallpaper, and anyone can change it in **Display Properties** (right-click the desktop → Properties).
  - Choices: original built-in scenes, the MOL logo, a solid colour, shared library pictures or your own upload, with Center / Tile / Stretch / Fill.
  - Changes show up for everyone instantly, with an Undo.
  - To keep it friendly: a history to restore from, a per-person cooldown (default 5 minutes), thumbs-down votes that change it back (default 3, or a majority of people online if that's smaller), and an admin lock (**Admin → Wallpaper**).
  - Uploaded wallpapers are shared library pictures: not end-to-end encrypted, with photo metadata removed.
- **Buddy List** with groups, online/offline/away/idle, sign-on balloons and door sounds. A dropped connection (a phone going to the background, a network change) keeps you signed on, shown as idle, for 90 seconds, so buddies don't hear the door every time you switch apps; door sounds play at most once per buddy every 2 minutes.
- **Instant Messages** that look like the classic IM window: fonts, colors, bold/italic/underline,
  links, smileys, typing indicator ("is typing…" / "has entered text"), warning level, Warn, Block,
  Expressions and Send with a send-rate meter.
- **Chat rooms** with invites, **shareable invite links**, and full history for people who join later.
- **Auto-join "MOL Lounge"**: everyone who signs up lands in it (admins can mark other rooms too).
- **Pictures and files** up to 4 GB, encrypted on your device (photos are shrunk first).
- **Away messages** with `%n`, `%d`, `%t`, one auto-response per conversation, idle time.
- **Profiles and buddy icons**: a "Most Popular Buddy Icons" picker with 73 original animated pixel-art icons in categories, plus your own uploads, including **batch upload** (many files or a whole folder, captions from filenames, "Only me" or shared).
- **MOL Library**: share buddy icons, pictures/GIFs and sounds with everyone on MOL (clearly labelled; these are deliberately not end-to-end encrypted). Admins can remove anything. Switch anything you uploaded between **shared** and **private** at any time in **My Uploads** (Start menu, My MOL menu or Me tab); when something is made private, anyone using it goes back to the default.
- **Sounds**: original AIM-style sound-alikes for each event (door open/slam, IM in/out, ring, file done, drop, /moo and more), a Test button per slot, load your own sound for any slot, and record your own Welcome / Goodbye / "You've got IMs" voice lines. The admin can set **server default sounds** per event (Admin → Sounds); each sound plays your own choice first, then the server default, then MOL's built-in sound.
- **Display names**: everyone can pick a display name (Edit Profile, or Me on the phone) and format their screen name AIM-style. You still sign on with your screen name, and Get Info always shows it. Display names are unique, can't copy someone's screen name, refuse invisible characters, can change once an hour, and admins can see the history and reset them.
- **Warn** (with decay and rate limits) and **Block**, enforced by the server.
- **Admin console**: users, invites, sign-up mode (invite / open link / both / closed), rooms, library, server default sounds, the shared wallpaper, storage, clean-up.
- **Every device sees your full history**, and optional push notifications that never contain message text.
- **Bachelor Bash**, a bachelor-party 3D shooter in the Games folder (public lobby) or from a chat's Games button. Up to 20 players, original art and sound. See [Bachelor Bash](#bachelor-bash) below.

All art and sounds are original (generated by `tools/generate_assets.py`). MOL is a fan project and isn't
affiliated with AOL, AIM or Microsoft.

## How the encryption works (short version)

Your password never leaves your device. It unlocks your personal keys, which are stored on the
server only in encrypted form, so any device you sign in on can read your whole history. Every
message, picture and file is encrypted for the people in the conversation before it's sent. The
server stores ciphertext only. Details and tradeoffs: [SECURITY.md](SECURITY.md).

**Save your recovery code.** Without it, an admin password reset gives you new keys, and messages
from before the reset can't be read anymore.

## Run it locally

Needs Node.js 24 or newer.

```powershell
npm install
npm run dev          # API on :8080, app on http://localhost:5173 (admin setup code: letmein)
```

Or run the production build on one port:

```powershell
npm run build
$env:ADMIN_SETUP_CODE = 'letmein'; npm start   # http://localhost:8080
```

The first person to sign up with the admin setup code becomes the admin (and gets the MOL Lounge).
After that, use **Start → MOL Admin → Invites** to invite friends, or switch sign-up to "open link".

## Bachelor Bash

A boomer-shooter-style party game with original art, sound and maps (Vegas Hotel Suite and Rooftop Pool Party). Nobody gets hurt: people get soaked or confetti'd and respawn.

- **Graphics:** real 3D (three.js/WebGL2) with lit, furnished rooms, low-poly animated characters with pixel faces, and pixelated, gritty textures, or **Classic 2.5D** (a raycaster with pixel-art sprites). Pick it, plus Quality (Low/Medium/High) and a CRT look, in the game's Settings. Phones without WebGL2, or too slow for 3D, drop to Low and then to Classic automatically.

- **Modes:** Free-for-all, Teams (Groom's Crew vs Best Man's Crew) with time and frag limits, and **Survival: Protect the Bachelor**, a co-op wave mode where everyone defends the Bachelor (his face is the MOL buddy's) from party poopers, noisy neighbours, paparazzi, bouncers and bosses. Survival has a shop between waves, revives and a per-server leaderboard.
- **Weapons:** champagne-cork popper, confetti cannon, beer grenades (a splash gets you **wasted**: wobbly, blurry screen, drifting aim, stumbling and briefly reversed strafe), water pistol, super-soaker, and party cash for tipping.
- **Drinks** are power-ups (Beer, Bomb Shot, Whiskey, Tequila, Water, Pizza) and fill a **buzz meter**: a little buzz helps, too much gets you wasted. Survival also drops timed **power-ups** (Last Call, Keg Refill, Double Cash, Happy Hour, Disco Ball, Best Man's Speech, Free Round, DJ Booth, Party Bus); a few appear in deathmatch too.
- **Showroom:** on the hotel suite, toss party cash to the (fully clothed) show performers and they dance for you. Admins can switch the performers off for this server (in the game's menu).
- **Controls:** PC uses pointer-lock mouse look, WASD, Space, Shift, E, 1–6 / wheel, Tab and B. Phones play in landscape with twin thumb sticks, buttons, a weapon wheel and optional gyro aim. **Reduce motion** swaps the wasted wobble and blur for a vignette and slower turning.
- **Multiplayer** is server-authoritative at 20 ticks a second with client prediction, interpolation and lag compensation. The simulation lives in `packages/shared/src/bash` and runs on the server as a public game (`packages/server/src/games/bash`), or in the browser for offline practice with bots. Public games are server-visible, so the lobby says so.

All of the game's art is made in code (textures, models, pixel sprites, sounds) except the Bachelor's face, a photo of the MOL buddy. The 3D renderer uses [three.js](https://threejs.org) (MIT licence), loaded only when the game opens.

`node scripts/bash-loadtest.mjs --players 20` runs 20 client bots against the real simulation in real time and reports tick timings, CPU, memory and bandwidth. `node scripts/bash-ws-loadtest.mjs --url http://localhost:8080 --admin-code <code>` signs up 20 bot players on a fresh test server and plays them through the public lobby over WebSockets.

## Tests

```powershell
npm run typecheck
npm test             # crypto + server integration tests (vitest)
npm run build
npm run test:e2e     # multi-user browser tests and a Bachelor Bash bot match (Playwright; uses Edge locally, Chromium in CI)
```

The end-to-end suite signs up several users in real browsers and checks IMs, typing, history on a
second device, encrypted files, away messages, rooms with late joiners, share links, the Lounge,
Warn/Block, Messenger mode on a phone-sized screen, and finally scans the server's database and file
store to make sure no plaintext was ever stored.

### Testing notifications on a real phone

Push notifications can't be tested in an emulator, so check them by hand after a deploy:

- **iPhone (iOS 16.4+):** open the site in Safari → Share → **Add to Home Screen** → open MOL from the new icon → Me → **Install MOL & notifications** → **Turn on notifications** → allow → **Send test notification**. Then lock the phone, have a friend IM you, and check the notification arrives and opens that IM, with the unread count on the app icon.
- **Android (Chrome):** open the site → Me → **Install MOL & notifications** → **Install MOL** (or ⋮ → Install app) → open the installed app → **Turn on notifications** → allow → **Send test notification**. Then switch to another app, have a friend IM you, and tap the notification.
- **Typing and pictures (installed app, iPhone and Android):** open an IM and tap the message box. The header, the newest messages and the box you're typing in should all stay on screen above the keyboard, and the chat should scroll when you drag it. Tap a picture: it opens full screen on black. Pinch or double-tap to zoom, swipe left/right for other pictures, swipe down or tap ✕ to close, and use Save/Share.
- Notifications only say "You have a new IM" (never the text), skip devices where MOL is on screen, and come at most once per chat every 15 seconds.

### Upgrades keep your data

The database lives on App Service's persistent `/home` share and files live in Blob Storage, so a
deploy never wipes chats. Schema changes are numbered, additive migrations in
`packages/server/src/db.ts`, tracked with SQLite's `user_version`. Before migrating, the server takes a
`VACUUM INTO` backup, which is uploaded to Blob in production. `packages/server/test/upgrade.test.ts`
builds a database with the first released schema and checks that everything is still readable after
upgrading.

## Deploy to Azure

MOL runs on **Azure App Service (Linux, B1, always on)** with **SQLite** on the app's persistent
`/home` share and **Blob Storage** for encrypted files and nightly database backups. GitHub Actions
deploys every push to `main` using OpenID Connect, so no Azure passwords are stored in GitHub.

Rough cost: about US$13/month for a new B1 plan (or $0 extra if you share an existing plan), plus a
few cents per GB per month of files. Downloads up to 100 GB/month are free.

1. Sign in: `az login` and `gh auth login`.
2. Create the resources (asks before creating anything):
   ```powershell
   ./scripts/azure/deploy-infra.ps1 -ResourceGroup rg-mol -Location westus2 -AppName mol-brettsbox -PublicUrl https://mol.brettsbox.com
   # Add -ExistingPlanId <plan resource id> to share an App Service plan you already pay for.
   ```
   It prints the **admin setup code** and the DNS records to add.
3. Let GitHub deploy (creates an Entra app with a federated credential, scoped to just this web app):
   ```powershell
   ./scripts/azure/setup-oidc.ps1 -ResourceGroup rg-mol -AppName mol-brettsbox
   ```
   Push to `main` (or run the **Deploy** workflow) and it builds, tests and deploys.
4. Custom domain. At your DNS host add:
   - `CNAME mol → mol-brettsbox.azurewebsites.net`
   - `TXT asuid.mol → <customDomainVerificationId printed in step 2>`

   On **Cloudflare**, keep the CNAME **DNS only (grey cloud)**. Proxying it blocks the free App
   Service managed certificate from being issued and renewed. Then:
   ```powershell
   ./scripts/azure/bind-domain.ps1 -ResourceGroup rg-mol -AppName mol-brettsbox -Hostname mol.brettsbox.com
   ```
5. Open https://mol.brettsbox.com, sign up with the admin setup code, and invite your friends.

### Configuration (App Service settings)

| Setting | Meaning |
| --- | --- |
| `PUBLIC_URL` | The address people use (used for invite/reset links and CORS). |
| `ADMIN_SETUP_CODE` | Lets the first sign-up become admin. If unset, a random one is printed in the log. |
| `DATA_DIR` | Where the SQLite database lives (`/home/data` on App Service). |
| `STORAGE_ACCOUNT_URL` | Blob endpoint for files and backups. If unset, files go to `DATA_DIR`. |
| `PRESENCE_GRACE_SECONDS` | How long someone whose connection dropped (e.g. a phone going to the background) stays signed on, shown as idle, before buddies hear the door close. Default 90. |
| `TRUST_PROXY` | Proxy hops to trust for client IPs (`1` on App Service, `0` or unset when serving directly). |

## Project layout

```
packages/shared   crypto (libsodium), wire protocol and rich-text schemas shared by client and server
packages/server   Fastify + WebSocket + built-in node:sqlite; bundled to one file with esbuild
packages/web      Preact app: XP desktop shell, Messenger shell, windows, state
infra/            Bicep for App Service + Storage
scripts/azure/    deploy-infra, setup-oidc, bind-domain
tools/            original art and sound generators (generate_assets.py runs starter_icons.py and generate_sounds.py)
e2e/              Playwright end-to-end tests
```
