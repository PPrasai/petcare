# PetCare

PetCare is a web app for looking after your household's pets. It keeps each pet's health records,
reminders, daily care, documents and costs in one place, and it has an emergency page you can
share if a pet goes missing. It installs on a phone like an app, keeps working with no signal, and
syncs when you are back online. Everyone in the household sees the same pets.

It is for families, couples and flatmates who share the care of a dog, a cat or any other pet, and
who are tired of asking "did you feed her?" and "when was the last jab?".

## What you can do

- **Keep a profile for each pet.** Dogs, cats, birds, rabbits, fish, horses and more. Add breed,
  birth date, colour, microchip, insurance and diet, and a weight chart with other measurements.
  Archive a pet (passed away, rehomed, lost) and its history is kept.
- **See what needs doing today.** The home screen lists your pets with the most urgent first:
  what is overdue, what is due today and what is coming up this week.
- **Set reminders.** Walks, medication, grooming, vet visits or anything else. They can repeat
  daily, weekly, monthly, yearly or every few days, at one or two times a day, for everyone or
  just for you.
- **Log care in a tap.** Mark a dose as given, log a meal or a walk, and save usual meals as presets.
- **Keep health records.** Vaccinations with the next due date, medications and doses, vet visits
  with findings and costs, conditions and allergies, and a symptoms journal.
- **Store documents and photos.** Vet records, certificates, receipts, insurance and lab results,
  as images or PDFs.
- **Track spending.** Add expenses per pet, with a receipt, and see the month and year add up.
- **Save contacts.** Vets, clinics, groomers and sitters, one tap to call or email.
- **Share an emergency card.** Choose what a finder may see, such as your phone number, the
  pet's medical alerts and a photo. Print the QR code on a tag. A finder opens the page with no
  account, can send you a message and share their location, and you see it in the app. You can
  mark a pet as lost and turn the link off at any time.
- **Share the household.** Invite people by link or QR code as owner (full access), caretaker (can
  log care and change records) or viewer (can look, and see the emergency card).
- **Get reminders where you are.** Push notifications on your phone, with lead times you choose,
  and a calendar address you can add to Google, Apple or Outlook calendar.
- **Own your data.** Download an export of your data, or delete your account.
- **Try before you sign up.** "Try the demo" opens the app with sample data. It needs no account
  and sends nothing to a server.

## How it works

- **Works offline.** The app is a progressive web app. Every screen is saved on the device, so it
  opens and works with no connection. Changes are stored on the phone first and sent to the server
  when you are online. A small indicator shows whether you are online and how many changes are
  waiting, and the Sync screen lists what happened.
- **Works on phones and computers.** It uses a bottom bar on a phone and a sidebar on a wide screen.
- **Sign in** with an email and password, or with Google, GitHub, Microsoft or Apple when the
  server is set up for them.
- **Sync keeps people in step.** Two people can change the same pet while offline and their edits
  are merged when they reconnect. A device that has been offline for more than 90 days does a
  full refresh.
- **Private by default.** Only members of a household can see its pets. Anyone with an emergency
  link sees only the fields the owner ticked. Passwords, cookies and record contents are not logged.
- **Built with** React and TypeScript for the web app, Fastify and Node for the API, PostgreSQL
  for storage, Redis for rate limits, and Web Push for notifications. Traces go to
  OpenTelemetry. The app is in English.

## Status

The app is built and tested end to end: offline use, sync between devices, sharing, push,
accessibility and load. It is deployed at petcare.pprasai.io.

Coming next: a pet picker and list pages for households with many pets.

## Running it locally

For developers. You need Node 24 and Docker.

```sh
node scripts/setup.mjs   # checks your tools, installs packages and git hooks (add --check to only look)
pnpm dev                 # Postgres, Redis and Grafana in Docker; API on :3000, web on :5173
pnpm test                # unit and integration tests
pnpm verify              # everything CI runs; do this before a commit
```

Then open http://localhost:5173. Settings for the API are in `apps/api/.env`, copied from `.env.example` by the setup script.
Set `BETTER_AUTH_SECRET` to 32 or more random characters.
`pnpm e2e` runs the browser tests and `pnpm perf` runs the load test.

Deploying: a merge to `main` runs CI and then deploys to a single server with Docker. See
`deploy/README.md` for how it works and how to roll back.
