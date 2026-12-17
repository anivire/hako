# AGENTS.md

Guide for coding agents working on hako, a self-hosted panel for game servers. Every server runs in its own Docker container, and every game is described by a template, so a new game is a JSON file and not new code. `README.md` covers what the app does and how to deploy it; this file covers how to change the code. `DESIGN.md` is the design system. Read it before changing anything visual. `docs/games.md` is the game template reference.

## Layout

Nx workspace with npm workspaces, Node.js 22.12+.

| Path | What lives there |
|---|---|
| `apps/api` | Hono server, Drizzle ORM on SQLite (`better-sqlite3`), Docker through `dockerode`. `src/routes` (HTTP and WebSocket handlers), `src/games` (template registry and built-in templates), `src/runtime` (containers, console, stats), `src/addons` (mod and plugin sources), `src/options` (option sources for template variables: Minecraft versions, Modrinth and CurseForge modpacks), `src/services` (files), `src/lib` (auth, http, validation), `src/db/schema.ts`, migrations in `drizzle/` |
| `apps/web` | React 19 SPA: React Router, TanStack Query, Tailwind CSS v4, i18next. `src/pages` (one file per route, wired in `src/router.tsx`, loaded lazily with `page()` unless the page is the first screen), `src/components` (`server/` holds the server page tabs), `src/lib` (API client, queries, i18n, helpers), `src/locales` |
| `packages/ui` | `@hako/ui`, a thin brand layer over the UI kit `@anivire/kata-ui`: re-exports the kit and adds the logo and mascot, the `hako` theme preset and colours, and `EmptyState` with the mascot. Import UI from `@hako/ui`, not from the kit directly |
| `packages/shared` | Types, zod schemas and constants shared by API and web (`@hako/shared`), including `gameTemplateSchema` |

The web dev server proxies `/api` (including WebSockets) to the API on port `3000`. Production is one Docker image where the API also serves the built web app.

## Commands

```bash
npm install
npm run dev          # web on :5173 and API on :3000 in watch mode
npm run typecheck    # tsc across all packages
npm run build        # production build
npm run db:generate  # new Drizzle migration after editing apps/api/src/db/schema.ts
npm test -w api      # template, variable and properties tests
npm test -w web      # log highlighter tests
```

Before finishing a change, run the typecheck for every package you touched, `npm test -w api` for API changes and `npx vite build` in `apps/web` for frontend changes. Migrations run automatically when the API starts. Local development needs a running Docker daemon to start servers; everything else works without it.

## Code style

- TypeScript in strict mode with `noUnusedLocals` and `noUnusedParameters`.
- Single quotes, no semicolons, 2-space indent, long single-line JSX attributes are normal. There is no formatter config: do not run Prettier over files.
- Do not add code comments. Explain decisions in the conversation or the commit message.
- Tailwind utility classes inline, `cn()` from `@hako/ui` for conditional classes, small components in the same file as their only user.
- Effects are only for syncing with things outside React (WebSockets, DOM, timers, storage). Derive values during render, handle actions in event handlers, fetch through TanStack Query.
- Prefer the primitives from `@hako/ui` over new ones. A new generic component, or a fix or a new variant of an existing one, goes into the UI kit [kata-ui](https://github.com/anivire/kata-ui) (`@anivire/kata-ui`), not into this repo: build it there with a showcase example, publish a new version, then bump `@anivire/kata-ui` in `packages/ui/package.json` and run `npm install`. Generic means it knows nothing about hako's data and would make sense in another app. Only hako-specific UI (logo, mascot, theme preset, wrappers that plug the mascot into kit components) lives in `packages/ui`; components tied to the app's data stay in `apps/web/src/components`.

## Games are data

The core rule: **never branch on a game id in code.** Anything game-specific belongs in its template.

- A template (`GameTemplate` in `packages/shared`) declares the Docker image, environment, command, data path inside the container, ports, memory limits, user variables, the console line that means "ready", how to stop the server and which addon sources apply. `docs/games.md` documents every field.
- Built-in templates live in `apps/api/src/games/builtin/*.json` and are registered in `games/registry.ts`. Admins add more by dropping JSON files into `GAMES_DIR` (default `DATA_DIR/games`); they are validated with the same schema at startup and a broken file is skipped with a log line.
- `{{KEY}}` in `image`, `env`, `command` and addon `params` is replaced with a variable value. Built-in keys: `SERVER_ID`, `SERVER_NAME`, `SERVER_MEMORY` (MB), `SERVER_PORT` (first port) and `SERVER_PORT_<NAME>`.
- Variables are validated by `resolveVariables()`: `select` values must be one of the options, `boolean` is `true`/`false`, `pattern` is a regex, `required` booleans must be `true` (used for EULAs), `editable: false` locks a value after creation. Validation errors are `VARIABLE_INVALID:<KEY>`. A variable that ends up in `image` must be a `select` or have a strict `pattern`.
- Variables can load their options from a `source` (`/api/games/:game/options/:key`, registry in `options/index.ts`, cached for 10 minutes), appear only `when` other variables have certain values, and belong to a wizard `step` (`setup` or `settings`). `variableVisible()` in `packages/shared` is the single rule for visibility on both sides.
- Templates can carry an `icon` (`GameIcon` in `components/game-icon.tsx` draws SVG data URIs as a mask in the current colour) and `configs`: files such as `server.properties` edited on the Configuration tab (`components/server/config.tsx`, parser and writer in `packages/shared/src/properties.ts`). Game settings that belong to a config file stay out of template variables.
- New servers are created on a separate page, `/servers/new` (`pages/new-server.tsx`): game, version (`setup` variables, skipped when a template has none), settings, review. The form is generated from the template (`VariablesForm` in `components/variables-form.tsx`), and the server settings tab uses the same component. Template texts are either a string or `{ ru, en }`; show them with `useText()` from `lib/i18n.ts`.

## Runtime

- `runtime/instances.ts` keeps one `Instance` per server: status (`offline`, `starting`, `running`, `stopping`), the console history, the attached stdin and the stats stream (CPU, memory, network totals). `GET /api/system` reports whether Docker answers.
- Containers are attached with a raw `http.request` upgrade (`attachSocket`) and `Content-Length: 0`. Do not go back to `container.attach()` from dockerode: it sends a request body, and Docker hands everything after the headers to the game's stdin, so the first command arrives with junk in front of it.
- Environment variables whose template value is a single `{{KEY}}` that ends up empty (hidden or unset variables) are not passed to the container at all (`containerEnv` in `games/registry.ts`), so images fall back to their own defaults; a literal empty value such as `MEMORY=""` is still passed.
- New servers get ports that are free in the hako database, in published ports of running Docker containers and on the host (`allocatePorts` in `routes/servers.ts`).
- Servers have an optional `icon` (https URL or a PNG/JPEG/WebP/GIF data URL, checked by `serverIconSchema`). The wizard takes the name and icon of the option picked in a search source (a modpack); the settings tab uploads one scaled to 128 px.
- When the API starts, `recoverInstances()` reloads the console history of every hako container from `docker logs` and re-attaches to the running ones, so the console survives panel restarts.
- The server page opens one console WebSocket for all tabs (`useServerSocket` in `lib/server-socket.ts`). It keeps the raw log in a ref, the last 120 stats samples in state, and invalidates the file, config and addon queries when the status changes, so files created on the first start show up without a reload.
- The server page header shows the avatar, a summary from the template (the chosen option with an icon plus the first visible `source` variable, e.g. "Fabric 1.21.4"), the address and the uptime from `startedAt`. Stat cards (`StatCard` in `components/server/metric-chart.tsx`) show CPU, memory, disk (`GET /api/servers/:id/usage`, folder size cached for 30 s) and network.
- The console log can be filtered by level (`filterLog` in `lib/log-highlight.ts`): lines without a level, such as stack traces, belong to the last level seen.
- The console is xterm.js (`components/server/terminal.tsx`) with fit, search and web-links addons; raw ANSI from the game is written as is, and `lib/log-highlight.ts` colours `[time] [thread/LEVEL]` lines that come without colours of their own. Charts are `MetricChart`.
- Every start recreates the container (`hako-<id>`, labels `hako.server` and `hako.game`) from the current template and settings, so changed settings apply on the next start. Files live in a bind mount `SERVERS_DIR/<id>` mounted at the template's `dataPath`. In Docker the panel must see `SERVERS_DIR` at the same path as the host, because the Docker daemon resolves bind mounts on the host.
- Containers run with a TTY and open stdin; the console WebSocket (`/api/servers/:id/ws`) streams `history`, `log`, `status` and `stats` messages (`ConsoleMessage`) and accepts `{ type: 'command', command }`. Stats are only read while someone watches.
- Backups (`services/backups.ts`) are `.tar.gz` archives of the server folder in `BACKUPS_DIR/<id>`, without `volumes` folders and the template's `backup.exclude`. While the server runs, `backup.before` commands are sent first and `backup.after` after. Restore needs the server offline, and start is refused while a backup or restore runs. `servers.backup_limit` is how many are kept.
- SFTP (`services/sftp.ts`, `ssh2`) listens on `SFTP_PORT`. The login is `<username>.<server id>` with the panel password and the login rate limit; the user needs `files` on that server, and every path goes through `resolveInside()`. The host key is generated into `DATA_DIR/sftp_host_key`.
- Update checks (`services/updates.ts`) run a minute after start and then every 6 hours: the image digest in the registry against the local one, and `addonUpdates()` for servers with addons. The result is `Server.updates`; pulling a new image does not touch the running container.
- Worlds (`services/worlds.ts`) come from the template's `worlds`: `entry` with `{{NAME}}` finds them, `paths` are their files, `variable` or `property` holds the current one. Upload and delete need the server offline.
- Schedules (`services/schedules.ts`, table `schedules`) are cron expressions in the panel time zone with a list of steps (`ScheduleAction`: `command`, `say`, `wait`, `backup`, `start`, `stop`, `restart`). The cron parser is `packages/shared/src/cron.ts`. The scheduler ticks once a minute; `command`, `say` and `restart` are skipped while the server is offline, `say` uses the template's `console.chat.say`.
- Sleep (template `sleep`, `Instance.checkIdle`): with no players for the chosen minutes the server stops and a `hako-<id>-sleep` container (label `hako.sleep`, script in `runtime/sleep.ts`) takes its port. The panel is not on the host network, so the port can only be held by a container; the script exits with code 0 when a player joins and the panel starts the server. Sleeping is `offline` plus `Server.sleeping`, so offline-only actions keep working. `recoverInstances()` re-watches sleepers.
- TPS (template `tick`, `runtime/tick.ts`): one long-lived `docker exec` of `rcon-cli` per watched running server, polled every 5 s. Do not run a new RCON connection per poll: vanilla logs every RCON client thread start and stop. The latest value rides on `ServerStats.tick`.
- Crashes (template `crash`, `services/crash.ts`): an exit that was not asked for, with a non-zero code or a new crash report, sets `Instance.crash` with the log of that run. `GET /api/servers/:id/crash` analyses it on demand, the overview shows `CrashCard`; the state lives in memory and clears on the next start.
- Power actions for one server run one after another. Stop sends `stop.command` to stdin when the template has one, then falls back to `docker stop` with `stop.timeout`.
- When the API restarts, `recoverInstances()` re-attaches to running containers, so game servers keep running across panel updates.

## Addons

- An addon source implements `AddonSource` (`addons/types.ts`): `available`, `search`, `versions`, `resolve`. It gets only the template's interpolated `params`, never the game id. Register new sources in `SOURCES` in `addons/manager.ts`.
- `manager.ts` downloads the file into the server folder, checks the hash when the source gives one, records it in the `addons` table and installs required dependencies. Disabling renames the file to `<name>.disabled`.
- `modrinth.ts` maps the Minecraft server type to Modrinth loaders and picks `mods/` or `plugins/`.
- Player sync (`services/pack.ts`) works for templates that declare a managed `PACK_SHARE` variable. With it set, `/api/share/pack/<token>/pack.toml` is a packwiz pack of the enabled `mods/*.jar` (minus Modrinth projects with `client_side: unsupported`) plus everything in `client/` mapped to the instance root, and `instance.zip` is a Prism instance (loader version from Prism meta, `packwiz-installer-bootstrap` as the pre-launch command, pack URL built from `APP_URL`) that players import by link. The Modrinth `clientDir` param puts projects with `server_side: unsupported` into `client/mods`. Only files from the generated index are served. For a linked modpack (`addons/client-pack.ts`) the pack is the client side of the modpack itself instead of the server mods: the uploaded `.mrpack` (a visible `file` variable ending in `.mrpack`), else the version from `.modrinth-modpack-manifest.json` or `.curseforge-manifest.json` that the image writes. Files with `env.client: unsupported` are skipped, downloads become packwiz metafiles pointing at the CDN, `overrides`/`client-overrides` are extracted to `DATA_DIR/modpacks/<key>`, and the loader version comes from the modpack. Modpacks are unpacked as a stream (`extractZip`), never whole in memory. For a linked modpack, and for any server while sync is on, the addons overview marks every mod with `side` (`both`, `client`, `server`) and also lists the modpack's mods that are not on the server yet, so the list is filled before the first start. The wizard reads the name and `overrides/icon.png` of a picked `.mrpack` in the browser (`lib/mrpack.ts`) and uses them as the server name and avatar; the server avatar goes into `instance.zip` as the Prism instance icon (`iconKey`). Unlinking (`unlinkModpack`) needs the modpack installed on the server (`MODPACK_NOT_INSTALLED` otherwise), takes the loader and game version from the modpack, and keeps its client side for players: client-only mods are downloaded into `client/mods` and the override folders are copied into `client/`, except jars already in the server `mods/`.

## Modpack builder

- `/packs` is a Minecraft modpack builder shared by all users (only the author or an admin deletes a pack). Tables `packs` and `pack_entries`, code in `apps/api/src/packs` (`catalog.ts` talks to Modrinth and CurseForge, `store.ts` keeps packs, `sync.ts` puts a pack on a server, `export.ts` writes the `.mrpack`), routes in `routes/packs.ts`, pages `pages/packs.tsx` and `pages/pack.tsx` with components in `components/pack`.
- An entry is one project with a pinned file version: type (`mod`, `resourcepack`, `shader`, `datapack`), side, and its dependencies as `{ platform, projectId, slug }`. A dependency counts as present when the platform and project match or the slug matches, so a CurseForge mod is satisfied by the Modrinth copy of its dependency. Adding a project pulls in its missing required dependencies (`explicit: false`). `packOrphans`, `packProblems` and `versionFits` in `packages/shared/src/packs.ts` are the single rules for the tree, the problem list and compatibility on both sides.
- CurseForge files without `downloadUrl` (the author forbids third-party downloads) stay `manual` until someone uploads the jar; the upload must match the CurseForge sha1 and lands in `DATA_DIR/packs/<id>/jars`.
- Overrides live in `DATA_DIR/packs/<id>/tree` as `overrides/`, `client-overrides/` and `server-overrides/`, edited through the same file routes as server files (`routes/files.ts`, scope `pack-<id>` in the web API client).
- An existing server becomes a pack with `POST /api/servers/:id/pack/import` (`packs/import.ts`, the "Edit in the builder" card on the addons tab): jars in `mods/`, `client/mods` and the resource and shader pack folders are matched by sha1 on Modrinth in bulk (`identifyFiles`), the rest by CurseForge fingerprint (murmur2, `lib/murmur2.ts`, `identifyCurseforge`) and renamed to the file name the pack expects, unknown jars go to `server-overrides` or `client-overrides`, `config/` and `defaultconfigs/` to `server-overrides`, the rest of `client/` to `client-overrides`, then the server is linked and synced. Modpack servers have to be unlinked first.
- Import, sync, applying updates and switching the Minecraft version run as background jobs (`lib/jobs.ts`, in memory, `GET /api/jobs/:id`); the web client polls them with `runJob()` from `lib/jobs.ts` and shows `JobProgress`. Modrinth calls from the builder go through `mrRequest()`, which spaces requests and retries on HTTP 429.
- Every change bumps `packs.revision`. A server linked to a pack (`servers.pack_id`) is outdated while its `pack_revision` differs. Sync downloads the pack into the server (client-only mods into `client/mods`, resource packs and shaders into `client/`, data packs into the world), records what it placed in `.hako-pack.json` and later removes only those files, so files added by hand survive. Overrides are copied only when they changed in the pack since the last sync, so config edits made on the server are kept. Server-only mods from the manifest are left out of the player pack.

## Backend conventions

- Routes validate input with `parseBody()` and zod schemas from `packages/shared`, and return JSON.
- File uploads (`/files/upload`) are streamed to disk up to `MAX_UPLOAD_BYTES` from `@hako/shared`; the web client checks the size before sending, because a request rejected halfway hangs behind the Vite proxy.
- Every file path from a client goes through `resolveInside()` in `services/files.ts`, which rejects anything outside the server folder, symlinks included.
- Users see their own servers, admins see all. `loadServer` in `routes/servers.ts` enforces this for every `/:id` route.
- Errors the user can see are short upper-case codes (`badRequest('PORT_TAKEN')`), translated in `errorMessage()` in `apps/web/src/lib/queries.ts`.
- Schema changes: edit `src/db/schema.ts`, run `npm run db:generate`, give the migration a descriptive name and commit it with the `drizzle/meta` snapshot.

## Frontend conventions

- **Appearance** (colour scheme, theme preset, page width) lives in `src/lib/appearance.tsx`, persisted to `localStorage` under `hako:appearance` and applied before first paint by the script in `index.html`. The default theme is `hako` (warm cardboard, hue 62) and the default page width is 100%. Pickers are in `components/theme-picker.tsx` and `components/appearance-panel.tsx` (rail popover); the full page is `/settings`.
- Pages fill the free space: `Page` is a flex column, grids use `grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))]`, and anything that should take the remaining height (the console) is a `relative flex-1` box with an `absolute inset-0` scroller inside, so its content never stretches the page.
- Layout follows yoru: a left rail on desktop (`AppShell` in `components/app-shell.tsx`, navigation in `NAV`, language and account menus at the bottom) and a top bar with a menu on phones. Every page is wrapped in `Page` and starts with `PageHeader`.

- Every user-facing string goes through i18next, in both `src/locales/ru.ts` and `src/locales/en.ts`; `en` is typed against `ru`.
- API calls live in `src/lib/api.ts`, query keys in `src/lib/queries.ts`.
- Server page tabs are in `components/server/`; the active tab and the file manager path live in the URL search params.
