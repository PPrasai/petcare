# PetCare

PetCare is a web app for looking after your household's pets. It keeps each pet's health records,
reminders, daily care, documents and costs in one place, and it has an emergency page you can
share if a pet goes missing. It installs on a phone like an app, keeps working with no signal, and
syncs when you are back online. Everyone in the household sees the same pets.

It is for families, couples and flatmates who share the care of a dog, a cat or any other pet, and
who are tired of asking "did you feed her?" and "when was the last jab?".

It is live at [petcare.pprasai.io](https://petcare.pprasai.io).

**Contents**

1. [What the app does](#what-the-app-does)
2. [Running it locally (development mode)](#running-it-locally-development-mode)
3. [Code organization and architecture](#code-organization-and-architecture)

---

## What the app does

### Pets

- **A profile for each pet.** Dogs, cats, birds, rabbits, fish, horses and more. Add breed, birth
  date, colour, microchip, insurance, diet and a photo.
- **Add a pet in a few steps.** A short wizard asks the basics, then suggests the usual reminders
  for that kind of pet, such as walks, flea treatment, brushing, weigh-ins and a yearly check-up.
  Each suggestion can be switched off or changed before it is saved.
- **Weight and measurements.** A weight chart, plus any other measurement you want to track.
- **Archive a pet** when it has passed away, been rehomed or is lost. Its history is kept. A pet
  that has passed away is shown gently, and its reminders stop.

### Today and this week

- **Home shows what needs doing.** Your pets are listed with the most urgent first: what is
  overdue, what is due today and what is coming up this week.
- **Short lists, with "See all".** Each list on the home and pet screens shows a few rows and
  folds the rest into one line, such as "+4 more · See all" or "3 done today · See all". "See all"
  opens the full list in groups, with overdue and today's opened first, and Back returns you to
  where you were.
- **Done, skip or snooze** from a row or its menu. Most actions can be undone from the message
  that confirms them.

### Reminders and daily care

- **Reminders** for walks, medication, grooming, vet visits or anything else. They repeat daily,
  weekly, monthly, yearly or every few days, at one or two times a day, for everyone in the
  household or just for you.
- **Care routines and a care log.** Log a meal, a walk or a dose in a tap, and save your usual
  meals as presets.
- **Push notifications** on your phone. Choose which kinds you get (vaccinations, medications,
  care routines, reminders, vet visits) and how early each one arrives.
- **A calendar feed.** A private address you can add to Google, Apple or Outlook calendar, so
  reminders show up next to everything else. You can replace the address or turn it off.

### Health records

- **Vaccinations** with the next due date. The next one becomes a reminder by itself.
- **Medications and doses.** A course can be linked to the condition it treats. When a condition
  is marked resolved, the app offers to end the medications linked to it.
- **Vet visits** with findings and costs.
- **Conditions and allergies**, and a **symptoms journal**.
- **Recent activity** on each pet shows what was logged lately.

### Documents, costs and contacts

- **Documents and photos.** Vet records, certificates, receipts, insurance and lab results, as
  images or PDFs. Files chosen offline are uploaded when you are back online.
- **Expenses** per pet, with a receipt, and totals for the month and the year.
- **Contacts** for vets, clinics, groomers and sitters, with one tap to call or email.

### Emergency card

- **Choose what a finder may see**, such as your phone number, the pet's medical alerts and a
  photo.
- **A link and a QR code** to print on a tag. A finder opens the page with no account.
- **Finders can reply.** A finder can send you a message and share their location, and read your
  answers on the same page. You see each message, and each time the tag was scanned, in the app.
  You can hide a message.
- **Lost mode.** Mark a pet as lost so the page says so clearly. When the pet is home, the app
  offers to make a new link (the old tag stops working) or keep the current one.
- **Turn the link off** at any time.

### Household and sharing

- **Invite people** by link or QR code. Each person is an **owner** (full access), a
  **caretaker** (can log care and change records, but cannot delete pets or change the emergency
  card) or a **viewer** (can look, and see the emergency card).
- **Manage members.** Change roles, remove someone, leave a household or hand ownership to
  someone else.

### Account and settings

- **Sign in** with an email and password, or with Google, GitHub, Microsoft or Apple when the
  server is set up for them. Link or unlink sign-in methods and change your password.
- **Preferences**: light or dark theme (or match your device), weight, length and temperature
  units, time zone, date format, currency, and which notifications you get.
- **Own your data.** Download an export of all your data as a zip file, or delete your account.
- **Try before you sign up.** "Try the demo" opens the app with sample pets and records. It needs
  no account and sends nothing to a server.

### How it behaves

- **Works offline.** The app is a progressive web app. Every screen is saved on the device, so it
  opens and works with no connection. Changes are stored on the phone first and sent to the server
  when you are online. A small indicator shows whether you are online and how many changes are
  waiting, and the Sync screen lists what happened.
- **Two people, one pet.** Two people can change the same pet while offline, and their edits are
  merged field by field when they reconnect. If both changed the same field, the newer edit wins,
  and the Sync screen lets you put the other value back.
- **Updates itself.** When a new version is out, a banner offers to reload.
- **Phones and computers.** A bottom bar on a phone, a sidebar on a wide screen.
- **Accessible.** Screens are built for keyboard and screen-reader use, and every screen is
  tested automatically for accessibility problems, contrast and focus at phone, tablet and
  desktop sizes.
- **Private by default.** Only members of a household can see its pets. Anyone with an emergency
  link sees only the fields the owner ticked. Passwords, cookies and record contents are never
  logged.
- **English only** for now. Every piece of text lives in one file, ready for translation.

### Status

The app is built, tested end to end (offline use, sync between devices, sharing, push,
accessibility and load) and deployed. Coming next: a choice of colour looks for the whole app.

---

## Running it locally (development mode)

### What you need

| Tool    | Version     | Notes                                                                  |
| ------- | ----------- | ---------------------------------------------------------------------- |
| Node.js | 24 or newer | [nodejs.org](https://nodejs.org)                                       |
| pnpm    | 9           | Comes with Node. Run `corepack enable` once.                           |
| Docker  | any recent  | Docker Desktop on Windows and macOS. Runs Postgres, Redis and Grafana. |
| Git     | any         |                                                                        |

Windows, macOS and Linux all work. The commands below are the same on each.

### 1. Set up

```sh
git clone https://github.com/PPrasai/petcare.git
cd petcare
node scripts/setup.mjs
```

`setup.mjs` is safe to run again. It:

1. checks Node, pnpm and Docker (Docker missing is a warning, not an error);
2. copies `.env.example` to `apps/api/.env` if that file does not exist yet;
3. runs `pnpm install`, which also installs the git hook that checks commit messages.

Run `node scripts/setup.mjs --check` to only see what is missing, without changing anything.

### 2. Give the API a secret

Open `apps/api/.env` and set `BETTER_AUTH_SECRET` to 32 or more random characters. It signs
session cookies. One way to make one:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Every other key can stay blank. A blank key takes its development default (see the table below),
and the API refuses to start, with a message naming the key, if a value is invalid.

### 3. Start everything

```sh
pnpm dev
```

This runs `scripts/dev.mjs`, which:

1. starts the containers in `compose.dev.yaml` (project name `petcare-dev`);
2. starts the API with `tsx watch`, so it restarts when you save a file. On start it applies any
   new database migrations and starts the background jobs;
3. starts the web app with Vite, which reloads the page as you edit and forwards `/api` and `/cal`
   to the API.

Then open **http://localhost:5173**. Create an account with an email and password, or choose
"Try the demo".

Press `Ctrl+C` to stop the API and the web app. The containers keep running. To stop them:

```sh
docker compose -f compose.dev.yaml down       # keeps your data
docker compose -f compose.dev.yaml down -v    # also deletes the database
```

### What runs where

| Address                | What                                                                 |
| ---------------------- | -------------------------------------------------------------------- |
| http://localhost:5173  | The web app (Vite dev server)                                        |
| http://localhost:3000  | The API. `/api/health` says it is up, `/api/ready` that it can serve |
| `localhost:54329`      | Postgres 17. Database, user and password are all `petcare`           |
| `localhost:63799`      | Redis 7 (rate limits only; nothing is persisted)                     |
| http://localhost:3001  | Grafana, with the PetCare dashboards and alert rules                 |
| `localhost:4318`       | OpenTelemetry collector (traces, logs and metrics from the API)      |
| `apps/api/.data/files` | Uploaded files                                                       |

All container ports listen on `127.0.0.1` only.

### Development defaults

These apply when a key in `apps/api/.env` is blank. Production has no defaults for connection
strings and secrets. The full list, with checks, is in `apps/api/src/config/env.ts`.

| Key                           | Default in development                               |
| ----------------------------- | ---------------------------------------------------- |
| `PORT`                        | `3000`                                               |
| `APP_ORIGIN`                  | `http://localhost:5173`                              |
| `DATABASE_URL`                | `postgres://petcare:petcare@localhost:54329/petcare` |
| `REDIS_URL`                   | `redis://localhost:63799`                            |
| `EMAIL_PASSWORD_ENABLED`      | `true`                                               |
| `FILES_DIR`                   | `./.data/files` (inside `apps/api`)                  |
| `MAX_FILE_BYTES`              | 10 MB per file                                       |
| `HOUSEHOLD_QUOTA_BYTES`       | 500 MB per household                                 |
| `RUN_MIGRATIONS`, `RUN_JOBS`  | `true`                                               |
| `DISPATCH_CRON`               | every minute (sends due notifications)               |
| `EXTEND_CRON`, `PURGE_CRON`   | 02:30 and 03:00 every night                          |
| `RETENTION_DAYS`              | `90`                                                 |
| `LOG_LEVEL`                   | `debug`                                              |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://localhost:4318`                              |

### Optional features

These are off until you set them up.

- **Push notifications.** Run `pnpm --filter @petcare/api cli vapid` and copy the two keys it
  prints into `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. Without them, the Notifications settings
  say push notifications are not set up on this server.
- **Showing the emergency QR code again.** Run `pnpm --filter @petcare/api cli link-key` and put
  the result in `EMERGENCY_LINK_KEY`. Without it, a new emergency link is shown once, when it is
  made.
- **Sign in with Google, GitHub, Microsoft or Apple.** Set the client id and secret for the
  provider (`AUTH_GOOGLE_CLIENT_ID` and so on). The callback address to register with the
  provider is `http://localhost:5173/api/auth/callback/<provider>`. Each button appears only when
  its keys are set.
- **Password reset.** The app sends no email. Run
  `pnpm --filter @petcare/api cli reset-link someone@example.com` and the reset link is printed in
  your terminal.
- **Browser traces.** The web app sends traces through the API to Grafana. Set
  `VITE_OTEL_ENABLED=false` in `apps/web/.env` to turn this off, or `VITE_OTEL_SAMPLE_RATIO` to
  send fewer.

### Offline mode and the service worker

The Vite dev server does not register the service worker, so offline use, installing the app and
the update banner only work in a production build. To try them:

```sh
pnpm --filter @petcare/web build
pnpm --filter @petcare/web preview      # http://localhost:4173, /api still goes to :3000
```

Keep `pnpm dev` running in another terminal for the API. In Chrome, DevTools → Network →
"Offline" then lets you use the app with no connection and watch the changes queue up.

### Tests and checks

| Command             | What it does                                                                                                                                  | Needs                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `pnpm test`         | Unit tests, API integration tests and cross-app system tests (Vitest)                                                                         | Docker, for the API tests   |
| `pnpm e2e`          | Browser tests (Playwright). Builds the web app, starts its own Postgres, Redis and API in throwaway containers, and serves the build on :4173 | Docker, Playwright browsers |
| `pnpm verify`       | Everything CI runs, in order, and a report in `reports/`. Run it before you open a pull request                                               | Docker, Playwright browsers |
| `pnpm typecheck`    | TypeScript across the whole workspace                                                                                                         |                             |
| `pnpm lint`         | ESLint (with accessibility rules) and Prettier                                                                                                |                             |
| `pnpm lint:deps`    | Checks the layer rules described below                                                                                                        |                             |
| `pnpm lint:openapi` | Lints the API contract                                                                                                                        |                             |
| `pnpm perf`         | Load test: seeds large households into throwaway containers and measures the real API                                                         | Docker                      |
| `pnpm shots`        | Screenshots of every screen, at phone, tablet and desktop sizes                                                                               | Docker, Playwright browsers |
| `pnpm fingerprint`  | Rewrites the layout fingerprint (see "Layout fingerprint" below)                                                                              | Docker, Playwright browsers |

Install the browsers once with `pnpm exec playwright install chromium webkit`. The browser tests
run one at a time and take a while: run the files your change touches, and leave the full run to
CI.

To run one file or one test: `pnpm test apps/web/src/features/home` or
`pnpm e2e e2e/home.spec.ts -g "overdue"`.

### Common problems

- **"invalid configuration: BETTER_AUTH_SECRET …"**: the secret is missing or shorter than 32
  characters. See step 2.
- **The API cannot reach Postgres**: Docker is not running, or the containers did not start. Run
  `docker compose -f compose.dev.yaml ps`.
- **A port is in use**: another app holds 5173, 3000, 3001, 54329 or 63799. Stop it, or change
  the port in `compose.dev.yaml` and the matching URL in `apps/api/.env`.
- **The commit is refused**: the commit-msg hook rejects some trailers. See
  `scripts/check-commit-msg.sh`.

---

## Code organization and architecture

### The short version

PetCare is a **local-first** app. The browser keeps a full copy of the household's records in
IndexedDB and every screen reads from that copy, so the app is fast and works offline. Every
change is written to the local copy and to an **outbox** in the same transaction. A **sync
engine** sends the outbox to the API and pulls back what others changed. The API is the
authority: it checks permissions, merges concurrent edits field by field, and keeps a change log
that every device pulls from.

All record types (pet, reminder, vaccination and so on) are declared once, in a shared
**domain** package. The browser's database tables, the sync rules, the permission checks and the
reminder logic are all built from that one list.

```
 Browser (PWA)                                              Server
┌──────────────────────────────────────────────┐          ┌───────────────────────────────────────┐
│ features/  screens, forms, hooks             │          │ http/          Fastify routes, auth,  │
│    │                                         │          │    │           rate limits, errors    │
│ application/  use cases (PetService, ...)    │          │ services/      sync, households,      │
│    │  talks only to ports/                   │          │    │           files, emergency, push │
│ data/                                        │  HTTPS   │ repositories/  one per aggregate,     │
│   local/   IndexedDB (Dexie) + demo store    │  /api    │    │           unit of work           │
│   sync/    outbox, engine, scheduler   ──────┼─────────▶│ db/            Drizzle schema,        │
│   remote/  typed fetch client (OpenAPI)      │◀─────────┼    │           SQL migrations         │
│                                              │          │ jobs/          pg-boss: notifications,│
│ Service worker: precache, offline, push      │          │                nightly purge          │
└──────────────────────────────────────────────┘          └───┬───────────────┬───────────────┬───┘
                  ▲                                            │               │               │
                  └──────── Web Push ◀─────────────────────────┘          Postgres 17      Redis 7
                                                                     (records, change log,  (rate
                                                                      sessions, job queue)   limits)
        packages/domain     record types, rules, recurrence, permissions (shared by both sides)
        packages/contracts  openapi.yaml, records.schema.json, schema.sql (frozen API contract)
```

### The repository

```
petcare/
├── apps/
│   ├── web/                  The PWA: React 19, TanStack Router/Query/Form, Dexie, Zustand, Vite
│   └── api/                  The API: Fastify on Node 24, Drizzle + Postgres, Better Auth, pg-boss
├── packages/
│   ├── domain/               Shared, framework-free: record types, rules, recurrence, permissions
│   └── contracts/            The API contract (OpenAPI, JSON Schema, SQL) and generated types
├── tests/system/             Cross-app tests: the real sync engine against the real API
├── e2e/                      Playwright browser tests and their support code
├── scripts/                  Dev, setup, verify and the custom quality checks
├── deploy/                   Dockerfile, production compose, Caddy, VPS scripts, observability
├── .github/workflows/        ci (verify), deploy (build images, ship to the VPS), perf (manual)
├── compose.dev.yaml          Postgres, Redis and Grafana for local development
├── .dependency-cruiser.cjs   The layer rules (pnpm lint:deps)
├── eslint.config.js          ESLint, including jsx-a11y and react-hooks
├── vitest.config.ts          Three test projects: unit, api, system
├── playwright*.config.ts     Browser tests, screenshots, the demo and the build-binding variant
├── tsconfig.base.json        Strict TypeScript shared by every package
└── pnpm-workspace.yaml       apps/*, packages/*, tests/system
```

It is a **pnpm workspace**. The four packages are `@petcare/web`, `@petcare/api`,
`@petcare/domain` and `@petcare/contracts`. TypeScript project references (`tsc -b`) check them
together. There is no separate build step for the packages: the web app bundles them with Vite and
the API runs its source directly with `tsx`.

### Technology

| Concern         | Choice                                                            | Why                                                                        |
| --------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| UI              | React 19, plain CSS design system ("Pebble") on CSS variables     | Small bundle, full control of focus, contrast and layout                   |
| Routing         | TanStack Router, lazy screens                                     | Typed routes and search params; the first load stays small                 |
| Server state    | TanStack Query over the local database                            | Caching and invalidation, while the source of truth stays on the device    |
| Forms           | TanStack Form + Zod                                               | The same Zod schemas validate on the device and on the server              |
| Local storage   | Dexie (IndexedDB)                                                 | One table per record type, transactions across records, outbox and cursor  |
| Client state    | Zustand (three small stores)                                      | Session, connectivity and UI preferences only                              |
| Offline         | vite-plugin-pwa (Workbox)                                         | Precache every screen; prompt before updating                              |
| API             | Fastify 5 on Node 24                                              | Fast, schema-friendly, good hooks for auth, rate limits and tracing        |
| Database        | Postgres 17 with Drizzle ORM and hand-reviewed SQL migrations     | Transactions and row locks for sync; typed queries                         |
| Auth            | Better Auth (sessions in Postgres, cookie-based)                  | Email and password plus four social providers, no third-party auth service |
| Background jobs | pg-boss (queue in Postgres)                                       | No extra service; safe on several nodes                                    |
| Rate limits     | Redis                                                             | Shared counters; the API keeps working if Redis is down                    |
| Push            | Web Push (VAPID)                                                  | Works with the installed PWA, no vendor account                            |
| Observability   | OpenTelemetry → Grafana's otel-lgtm image (logs, traces, metrics) | Traces from the browser and the API, logs and metrics in one place         |
| Tests           | Vitest, Testcontainers, Playwright, axe-core                      | Real Postgres in every integration test, real browsers in every e2e test   |

### Records: one model for everything

Everything a household stores is a **record** with the same envelope:

```ts
{
  id: string;            // UUID, made on the device that created it
  type: RecordType;      // 'pet' | 'reminder' | 'vaccination' | ...
  householdId: string;
  version: number;       // goes up by one on every accepted change
  createdAt, createdBy, updatedAt, updatedBy: string;
  deletedAt: string | null;   // soft delete, so other devices learn about it
  data: { ... };         // the fields of this type, checked by its Zod schema
}
```

There are 19 record types, each in `packages/domain/src/entities/`:

| Group     | Types                                                                                  |
| --------- | -------------------------------------------------------------------------------------- |
| Pets      | `pet`, `measurement`                                                                   |
| Health    | `vaccination`, `medication`, `medicationDose`, `vetVisit`, `condition`, `symptomEntry` |
| Care      | `careRoutine`, `careCompletion`, `careLog`, `mealPreset`                               |
| Reminders | `reminder`, `reminderCompletion`, `reminderSnooze`                                     |
| Other     | `document`, `expense`, `contact`, `emergencyCard`                                      |

Each file calls `defineEntity`, which declares:

- the Zod schema of `data`;
- which fields **reference** other records (for example a dose's `medicationId`), so the server
  can reject a reference to a record in another household or one that was deleted;
- which fields hold **file ids**, so files are uploaded before the record that names them;
- the **parent pet** field, so deleting or archiving a pet reaches its records;
- how the record produces **due occurrences**, if it does (reminders, routines, vaccinations);
- the extra **IndexedDB indexes** the browser needs.

`packages/domain/src/registry.ts` is the one list of these. The Dexie tables, the sync service,
the permission table and the reminder logic all read it. Adding a record type means: one entity
file, one table and migration, and one line in `apps/api/src/repositories/sync-registry.ts`. A
system test (`tests/system/registry-extension.int.test.ts`) proves that nothing else is needed.

### Sync: how a change travels

**On the device** (`apps/web/src/data/sync/`):

1. A screen calls a use case, such as `PetService.update`.
2. In one Dexie transaction, the record is written to its table and an entry is added to the
   **outbox** (`outbox.ts`). The record is marked `_pending`, and the screen updates at once.
3. Several edits to the same record are merged into one outbox entry, unless that entry is
   already being sent, or unless merging would put a reference ahead of the record it points to.
4. The **scheduler** (`scheduler.ts`) starts a sync 2 seconds after the last change, every 60
   seconds while the app is open, and at once when the device comes back online. After a failure
   it waits 5 seconds, then doubles the wait up to 5 minutes.
5. The **engine** (`engine.ts`) first uploads any files chosen on this device, then pushes up to
   100 outbox entries, then pulls until it has caught up. Two sync calls at once share one run.

**On the server** (`apps/api/src/services/sync-push.ts`, `sync-service.ts`):

1. `POST /api/sync/push` takes the mutations in order. Each one runs in its own transaction.
2. A mutation id seen before returns the earlier answer, so a retried request never applies a
   change twice.
3. The server checks the record against its schema, the user's role (see Permissions), and every
   reference (same household, not deleted). A record can never move to another household.
4. If the record changed since the device last saw it, the server merges **field by field**:
   fields only one side changed are kept from both sides. If both changed the same field, the
   newer edit wins and a **conflict** row records the other value, so a person can restore it from
   the Sync screen.
5. Each accepted change bumps the record's `version` and adds a row to the **change log**, under
   a lock, so the log has one strict order.
6. `GET /api/sync/pull?cursor=…` returns the current state of every record changed after the
   cursor, 500 at a time (1,000 at most), with the next cursor.

**Back on the device** (`apply.ts`): pulled records, the outbox and the cursor are updated in one
transaction, and TanStack Query refreshes the screens that show the changed types.

Edge cases the design covers:

- **Offline for a long time.** The change log is kept for 90 days. A device whose cursor is older
  is told to do a full refresh, and local records the server no longer has are removed.
- **An older app meets a newer server.** Records of a type the app does not know are skipped and
  remembered. After the app updates, it fetches them again.
- **Rejected changes.** A change the server refuses (for example from someone who lost edit
  rights while offline) is taken off the outbox and listed as a problem on the Sync screen, with a
  message. A record the server never had, or no longer has, is removed from the device.
- **Sign-out.** Each account has its own IndexedDB database, and signing out leaves no unsaved
  form behind.

### Permissions

The whole permission table is one function, `packages/domain/src/permissions.ts`, used by the
server (and by the screens, to hide what you cannot do):

| Role      | Can                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| owner     | Everything, including members, invites, the emergency card, deleting and archiving pets                           |
| caretaker | Create and change any record except the emergency card; delete only what they created; not delete or archive pets |
| viewer    | Read only                                                                                                         |

Some types are append-only (a completion or a dose is never edited), and a "just me" reminder can
only name its author. The sync service enforces both. An integration test
(`apps/api/test/authz-matrix.int.test.ts`) is generated from the table and tries every role
against every type and action.

### Reminders and notifications

- **Recurrence** (`packages/domain/src/recurrence.ts`) works in the schedule's own time zone.
  An occurrence with no time is due at 09:00. A monthly day past the month's end falls on its last
  day. A time skipped by a daylight-saving change moves forward by the gap, and a time that
  happens twice uses the first.
- **What is due** (`due.ts`) turns reminders, routines and vaccinations into occurrences in a
  window. Overdue items stay listed until done, for up to 30 days.
- **Notifications** are derived on the server into `scheduled_notifications` rows, 30 days ahead,
  whenever a record changes and again every night. A job runs every minute, claims the due rows
  (`SKIP LOCKED`, so several API processes can share the work), and sends them with Web Push.
  Each user's lead times and "just me" reminders decide who gets what.
- **The calendar feed** (`GET /cal/<token>.ics`) serves 30 days back and 365 ahead, behind a
  private token. Making a new link stops the old one.

### Emergency cards

- An emergency card is a normal record. Its **public link** has a random token, stored only as a
  hash. With `EMERGENCY_LINK_KEY` set, the token is also kept encrypted (`infra/link-cipher.ts`),
  so the app can show the QR code again.
- `GET /api/public/emergency/<token>` returns only the fields the owner ticked, and records the
  scan. The finder's page (`/e/<token>`) needs no account, and it does not preload the rest of the
  app.
- A finder can post a reply with an optional location. The household reads replies, answers with
  notes that the finder sees on the same page, and can hide a reply. New replies send a push.
- Public routes have their own, stricter rate limits: 60 page loads a minute, and 5 replies.

### Accounts and security

- **Better Auth** (`apps/api/src/infra/auth.ts`) handles sign-up, sign-in, social providers,
  account linking and password changes. Sessions live in Postgres and travel in an HTTP-only
  cookie. Sign-in allows 5 attempts a minute.
- The first sign-in creates a personal household. Invites are short codes that expire in 7 days.
- **Origin checks** (`http/origin-hook.ts`) refuse a state-changing request from another site.
- **Helmet** sets the security headers, including a strict Content Security Policy.
- **Rate limits** (`http/rate-limiting.ts`): 300 requests a minute per user, with tighter limits on
  sign-in and the public routes. Counters live in Redis. If Redis is down, the API keeps serving
  every endpoint, reports itself as degraded, and counts in each process instead.
- **Files** are checked by their content, not their name (`file-type`), capped at 10 MB, and
  counted against a 500 MB household quota. They are served only to members of the household.
- **Logs** are structured (pino) and redact passwords, cookies, tokens and record contents.
  A unit test (`apps/api/test/redaction.test.ts`) checks this.

### The web app in detail (`apps/web/src`)

The web app is split into layers. `pnpm lint:deps` fails the build if an import breaks these
rules:

```
   app/  ──────────────▶ may import every layer (composition root)
    │
   features/ ──────────▶ application, ui, state, lib, domain        (never data, never app)
    │
   application/ ───────▶ application/ports, domain, lib              (pure use cases)
    │
   data/ ──────────────▶ application/ports, domain, contracts, lib   (adapters)

   ui/      imports no other layer        state/  imports no other layer
   lib/     imports no other layer
```

So a screen never touches IndexedDB or `fetch` directly. It calls a use case, the use case calls
a **port** (an interface), and the composition root decides which **adapter** fills each port.
That is how the same screens run against the real account or the in-memory demo.

| Folder               | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `main.tsx`           | Starts telemetry, builds the runtime, decides who is signed in before the first render, then renders the app.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `app/`               | The composition root. `runtime.ts` wires the live or demo data layer into the services. `router.tsx` declares the routes (`/`, `/pets`, `/pets/new`, `/pets/$petId`, `/emergency`, `/list`, `/more` and its pages, `/sign-in`, `/sign-up`, `/join`, `/e/$token`) and loads most screens lazily. `pwa.ts` registers the service worker and handles updates. `push-messages.ts` reacts to push messages while the app is open. `telemetry.ts` sets up browser tracing.                                                     |
| `application/`       | Use cases, one service per area: `pet-service`, `health-service`, `log-service`, `expense-service`, `document-service`, `household-service`, `emergency-service`, `conflict-service`, `account-service` and more. Also the pure logic the screens show: `today.ts` and `ranking.ts` (what is most urgent), `week-ahead.ts`, `care-list.ts`, `expense-summary.ts`, `pet-wizard.ts` (suggested reminders). No React, no storage, no network.                                                                               |
| `application/ports/` | The interfaces the use cases need: `RecordStore`, `RemoteApi`, `SyncControl`, `FileApi`, `PushControl`, `AuthApi`, `HouseholdApi`, `EmergencyApi`, `ImageReducer`, `PreferenceDevice` and others.                                                                                                                                                                                                                                                                                                                        |
| `data/local/`        | The Dexie database (`local-db.ts`), one per account, with one table per record type built from the domain registry, plus the outbox, the sync cursor and files waiting to upload. Also the on-device file cache (100 MB), the cached session for offline start, and the demo database and its seed.                                                                                                                                                                                                                      |
| `data/remote/`       | Typed HTTP clients built with `openapi-fetch` from the contract's generated types, and `network-gate.ts`, which tells the app whether the server can be reached.                                                                                                                                                                                                                                                                                                                                                         |
| `data/sync/`         | `outbox.ts`, `engine.ts`, `scheduler.ts`, `apply.ts`, `pending-files.ts`. `index.ts` is the public entry point that the system tests use.                                                                                                                                                                                                                                                                                                                                                                                |
| `features/`          | One folder per area: `home`, `pets` (profile, wizard, weight chart), `care` (reminders, routines, meal presets), `log`, `health`, `documents`, `files`, `expenses`, `contacts`, `emergency` (owner side and the public finder page), `household`, `lists` ("See all" pages), `settings`, `sync`, `auth` and `shell` (the frame, sidebar, bottom bar, update banner, crash screen). `shared/` holds hooks and helpers used by several features: toasts, undo, the form stack that keeps unsaved forms, permission checks. |
| `ui/`                | The design system, built on native elements: `Button`, `TextField`, `SelectField`, `Dialog`, `Sheet`, `Tabs`, `SegmentedControl`, `Switch`, `MoreMenu`, `Stepper`, `DropZone`, `EmptyState` and more. `tokens.css` holds the colours, spacing and type scale; `pebble.css` the component styles; `icons.tsx` the icon set.                                                                                                                                                                                               |
| `state/`             | Three Zustand stores: `session`, `connectivity` and `ui-preferences`, plus `update-store` (a new version is waiting) and `form-stack` (unsaved forms). A selector returns a primitive or uses `useShallow`.                                                                                                                                                                                                                                                                                                              |
| `lib/`               | Small pure helpers, such as date and number formatting.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `i18n/`              | `en.ts` holds every string the app shows; `t.ts` looks them up. `scripts/check-i18n.mjs` fails if a key is used but missing, or defined but unused.                                                                                                                                                                                                                                                                                                                                                                      |
| `public/`            | Icons, self-hosted fonts, `push-sw.js` (the push handler the service worker imports) and the finder page's static files under `e/`.                                                                                                                                                                                                                                                                                                                                                                                      |

**Reading data.** Screens use TanStack Query hooks whose query functions read from Dexie through
the services. After a local write or a pull, the sync engine reports which record types changed
and those queries are invalidated.

**The demo.** "Try the demo" swaps the data adapters for a separate IndexedDB database filled
from `packages/domain/src/demo-seed.ts`, with dates relative to today. The sync engine and the
remote clients are not created, so nothing leaves the device.

**The service worker.** Workbox precaches every built file, so every screen opens offline, and
falls back to `index.html` for any app route. `/api`, `/cal` and `/e/` are never served from the
cache. A new version waits until the person taps Reload in the update banner. If the entry
script fails to load (for example a half-finished update), a small guard in `index.html` reloads
once, then shows a "Try again" page.

**Styling.** `ui/tokens.css` defines every colour, size and font as CSS variables; components
use only those. Converted screens use Pebble classes, not utility classes, and
`scripts/check-pebble-classes.mjs` enforces that.

### The API in detail (`apps/api/src`)

The API is layered the same way, also checked by `pnpm lint:deps`:

```
   http/  ─────────▶ services/ ─────────▶ repositories/ ─────────▶ db/
  (routes)          (business rules)      (queries, one UoW)       (schema, migrations)

   jobs/ ──────────▶ services/            infra/ and config/ are used by every layer
   Nothing imports http/. services/ never import Fastify. repositories/ import db/ only.
```

| Folder          | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.ts`       | Loads `.env` in development, starts OpenTelemetry before anything else is imported, builds the server, starts the jobs, and shuts down cleanly (drains for up to 10 seconds).                                                                                                                                                                                                                                                                                           |
| `server.ts`     | `buildServer()`: the composition root. Creates the database pool, Redis, auth, repositories and services, and registers every route. It takes test seams (a clock, a fake push service, a fake identity provider) so tests run the real server.                                                                                                                                                                                                                         |
| `config/env.ts` | Parses and checks every environment variable with Zod into one typed `Config`. Refuses to start on a bad value.                                                                                                                                                                                                                                                                                                                                                         |
| `http/`         | One file of routes per area: `auth-routes`, `me-routes`, `household-routes`, `sync-routes`, `file-routes`, `push-routes`, `calendar-routes`, `emergency-routes`, `telemetry-routes` (relays browser traces), `system-routes` (`/api/health`, `/api/ready`, `/api/config`). Plus `actor.ts` (who is calling and their role), `origin-hook.ts`, `rate-limiting.ts`, `request-logging.ts` and `error-handler.ts`, which turns every error into the contract's error shape. |
| `services/`     | The business rules: `sync-push.ts` and `sync-service.ts` (the algorithm above), `household-service`, `invite-service`, `account-service`, `export-service` (zip of everything), `file-service`, `emergency-service`, `push-service`, `notification-derivation` and `notification-dispatcher`, `calendar-service`, `purge-service` and `readiness-service`. `app-error.ts` is the one error type.                                                                        |
| `repositories/` | Queries, one repository per area. `unit-of-work.ts` gives a service every repository bound to one transaction. `sync-registry.ts` maps each record type to its table.                                                                                                                                                                                                                                                                                                   |
| `db/`           | `schema/` is the Drizzle schema, split by area. `migrations/` holds the SQL migrations (`0000_init.sql` onwards). `migrate.ts` applies them under a Postgres advisory lock, so two API processes never migrate at once.                                                                                                                                                                                                                                                 |
| `infra/`        | Adapters to the outside: `auth.ts` (Better Auth), `cache.ts` and `rate-limit-store.ts` (Redis), `file-store.ts` (files on disk), `push-sender.ts` (Web Push), `link-cipher.ts`, `logger.ts` (pino with redaction), `telemetry.ts` and `metrics.ts` (OpenTelemetry).                                                                                                                                                                                                     |
| `jobs/`         | pg-boss workers: send due notifications every minute; re-derive schedules and purge old data every night.                                                                                                                                                                                                                                                                                                                                                               |
| `cli/`          | Operator commands: `reset-link`, `vapid`, `link-key`, `regenerate-links` and `seed-envelope` (the load-test data).                                                                                                                                                                                                                                                                                                                                                      |

**The database.** The main tables, by area:

- **Accounts:** `user`, `session`, `account`, `verification`, `rate_limit` (Better Auth),
  `user_preferences`.
- **Households:** `households`, `memberships`, `invites`.
- **Records:** one table per record type (`pets`, `reminders`, `vaccinations`, `care_logs` and so
  on). Each starts with the same envelope columns (`recordColumns()` in
  `db/schema/record-columns.ts`), then the type's own fields.
- **Sync:** `change_log` (the ordered feed devices pull), `sync_mutations` (mutation ids already
  applied), `conflicts`.
- **Files and notifications:** `file_objects`, `push_subscriptions`, `scheduled_notifications`,
  `calendar_tokens`.
- **Emergency:** `emergency_tokens`, `emergency_scans`, `emergency_replies`, `emergency_notes`,
  `emergency_seen`.

Migrations only add, never drop or rename (`apps/api/test/migration-expand-only.test.ts`), so the
previous version
of the API can still run against a migrated database during a deploy or a rollback. After you
change the Drizzle schema, run `pnpm --filter @petcare/api db:generate`, then review the SQL it
writes.

### The shared packages

**`packages/domain`** is plain TypeScript and Zod, with no Node or browser APIs (a layer rule
checks this). It holds the record types and registry, the envelope, the permission table,
recurrence and due-date rules, the per-field merge helpers, money and unit handling, care and
vaccine suggestions for new pets, preferences, sync constants (batch sizes, timings, retention)
and the demo seed. Both apps import it, so a rule is written once and behaves the same on the
device and on the server.

**`packages/contracts`** is the frozen API contract:

- `openapi.yaml`: every endpoint, request and response. `pnpm gen` turns it into
  `src/generated/api.d.ts`, which the web app's HTTP client is typed against.
- `records.schema.json`: the JSON Schema of every record. A test checks that the domain's Zod
  schemas accept exactly what it accepts.
- `schema.sql`: the reference database schema. An integration test checks the migrated database
  matches it.
- `samples/`: example requests and responses. `test/samples.test.ts` checks each one against the
  contract.

`scripts/check-contract-hashes.mjs` fails if a contract file changes without its recorded hash
being updated, so a contract change is always a deliberate step.

### Testing

| Layer           | Where                                             | How                                                                                                                                                                                                                                                                           |
| --------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit            | `packages/*/test`, `apps/web/src/**/*.test.ts(x)` | Vitest. Web tests use jsdom, Testing Library and `fake-indexeddb`.                                                                                                                                                                                                            |
| API integration | `apps/api/test/*.int.test.ts`                     | The real server (`buildServer`) against a real Postgres in a throwaway container (Testcontainers). Covers sync, conflicts, permissions, files, push, emergency, purge, rate limits, Redis down, backup and restore. `routes-coverage.test.ts` fails if a route has no test.   |
| System          | `tests/system/`                                   | The real web sync engine against the real API: idempotency, conflicts, and adding a new record type. May import only `apps/api/src/server.ts` and `apps/web/src/data/sync/index.ts`.                                                                                          |
| End to end      | `e2e/*.spec.ts` (about 60 specs)                  | Playwright in Chromium, and WebKit for layout, the PWA and the emergency page. Real API, real build, real service worker. Includes offline use, the demo, push, sign-out, the finder's page, accessibility (axe-core) at phone, tablet and desktop sizes, and keyboard focus. |
| Load            | `apps/api/perf/`, `pnpm perf`                     | 100 virtual users against 1,000 users and 20,000 records in each of 10 households. Fails if reads take over 300 ms or pushes over 500 ms (95th percentile), or the API uses over 512 MB.                                                                                      |

**Layout fingerprint.** `e2e/phone-unchanged.spec.ts` walks every screen and state and records its
structure (elements and classes) in `e2e/support/layout-fingerprint.json`. A change that alters a
screen's structure without meaning to fails the test. When a change is meant, run
`pnpm fingerprint` and commit the new file; `scripts/fingerprint-diff.mjs` shows exactly which
screens changed.

**Bundle budget.** `scripts/check-bundle-budget.mjs` checks the built web app and fails if the files the
service worker precaches, or the gzipped entry script, grow more than a set amount in one step.
Each accepted size is recorded in `scripts/bundle-baseline.json`.

### Quality gates

`pnpm verify` (`scripts/verify.mjs`) runs these in order and stops at the first failure. CI runs
the same command.

1. `typecheck`
2. `lint` (ESLint with jsx-a11y and react-hooks, then Prettier)
3. Pebble classes (no utility layout classes in converted screens)
4. i18n (every string key used exists, and every key is used)
5. `lint:deps` (the layer rules above)
6. `lint:openapi`
7. Contract hashes
8. Repo hygiene (no secrets or planning files tracked)
9. Runtime dependencies (only the approved list)
10. `test` (unit, API and system)
11. Tests of the scripts themselves
12. `e2e`
13. Bundle budget
14. `pnpm audit` (no high-severity issues in production dependencies)

### Deployment

- **ci** (`.github/workflows/ci.yml`) runs `pnpm verify` on every pull request to `main`.
- **deploy** (`deploy.yml`) runs on every push to `main`. It builds two images, `petcare-api`
  (Node) and `petcare-web` (Caddy serving the built PWA and forwarding `/api` and `/cal`), pushes
  them to GitHub's container registry, and asks the server over SSH to run that commit. The server
  waits for `/api/ready` and rolls back to the previous commit if it does not come up within 90
  seconds. Pull requests only build the images, so a broken Dockerfile shows up before merge.
- **perf** (`perf.yml`) runs the load test by hand.
- Production runs one API process with migrations and jobs, the server's shared Postgres and Redis, and
  Grafana (`deploy/observability/`) with the same dashboards and alert rules as development.

See [`deploy/README.md`](deploy/README.md) for the full setup and how to roll back.

### Conventions

- **TypeScript strict** everywhere, ES modules only.
- **One rule, one place.** A rule lives in `packages/domain` or in one service, and other code
  calls it.
- **Comments say why,** and many cite the planning item a rule comes from: ids such as
  `SPEC-petcare-003 5.6`, `CON-petcare-002 2.3`, `QA-36` or `DEF-062` refer to the project's
  specifications, contracts, quality checks and defect log. They are kept outside this repository.
- **Every visible string** goes in `apps/web/src/i18n/en.ts`.
- **Runtime dependencies** are limited to an approved list (`scripts/check-deps.mjs`). Ask before
  adding one.
- **Commits**: `pnpm install` sets up a commit-msg hook (`scripts/check-commit-msg.sh`).
- **Branches and pull requests**: work on a branch, open a pull request to `main`, and wait for
  `ci` to pass. Merging deploys.
