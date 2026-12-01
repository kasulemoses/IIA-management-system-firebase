# IIA Uganda management system

Part 1 is a public event directory built with Next.js App Router, TypeScript, Tailwind CSS and Cloud Firestore. The homepage opens the next 20 published events in chronological order. Each event has a stable URL under `/events/[slug]`. Times are displayed in Africa/Kampala.

## Run locally

Use Node.js 24, npm, the Firebase CLI and a Java runtime supported by your Firebase CLI.

```sh
npm ci
cp .env.example .env.local
firebase emulators:start --only firestore --project demo-iia-uganda
```

In another terminal, from the same directory, run:

```sh
node scripts/seed-demo.mjs
npm run dev
```

Open http://localhost:3000/events. The seed creates one fictional event for tomorrow, always in the local emulator. Re-running it updates the same document. Start with an empty emulator to see the empty calendar.

## Public event data

The application reads the default Firestore database using the Firebase client SDK in a server-only module. Firestore rules allow public reads of individual documents in `publicEvents`. Client writes and other collections have no allow rule. Everything written into a public document can be read directly, including any fields that the website does not display. Publish only information approved for the public website.

| Field | Type | Meaning |
| --- | --- | --- |
| Document ID | Lowercase hyphenated slug | Stable link, for example `sample-workshop` |
| title | Non-empty string | Published event name |
| description | Non-empty string | Public description, plain text |
| venue | Non-empty string | Public venue or delivery mode |
| startsAt | Firestore timestamp | Event start instant |

Drafts, registrations, member records and private online meeting links belong outside this collection. Removing a public document withdraws the detail page and listing. The initial writer is the local demo seed. Staff authentication and publication are the next increment.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Tests exercise the event repository with the real Firebase SDK and simulated Firestore HTTP responses. For a live smoke check, use the emulator instructions above. Follow the seeded event link, open an unknown slug, and stop the emulator to check the unavailable state.

## Hosted configuration

For a Vercel preview, configure a development Firebase project with the rules in this repository. Set `FIREBASE_PROJECT_ID` and `FIREBASE_API_KEY` to that project's ID and Firebase web API key. Leave `FIRESTORE_EMULATOR_HOST` unset on Vercel. Use a separate Firebase project for production. This public read path uses no service account. Deploying Firebase rules and provisioning a Vercel environment are separate operations.
