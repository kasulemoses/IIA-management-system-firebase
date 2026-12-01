# IIA Uganda management system

The public event directory and staff publishing workspace use Next.js App Router, TypeScript, Tailwind CSS and Cloud Firestore. The homepage opens the next 20 published events in chronological order. Each event has a stable URL under `/events/[slug]`. Times are displayed in Africa/Kampala.

## Run locally

Use Node.js 24, npm, the Firebase CLI and a Java runtime supported by your Firebase CLI.

```sh
npm ci
cp .env.example .env.local
firebase emulators:start --only auth,firestore --project demo-iia-uganda
```

In another terminal, from the same directory, run:

```sh
node scripts/seed-demo.mjs
node scripts/seed-staff.mjs
npm run dev
```

Open http://localhost:3000/events. The seed creates one fictional event for tomorrow, always in the local emulator. Re-running it updates the same document. Start with an empty emulator to see the empty calendar.

## Staff publishing

Open `/staff` and use a local account printed by the staff seed. Re-running the seed rotates those demo passwords. The editor can create, edit and preview drafts. The publisher can also publish the saved version or withdraw it. A draft edit leaves the previous public version visible until the publisher explicitly releases the change. Withdrawing removes the website listing and detail page. It has no effect on event cancellation policy.

Named accounts authenticate through Firebase Authentication (email and password). Each staff server action verifies the ID token and checks a private `staffAccess/{uid}` record. The only accepted `eventRole` values are `editor` and `publisher`. Access is provisioned by an authorised administrator. A Firebase login alone confers no staff permissions. For an actual environment, enable the email/password provider, create a named user in Firebase Auth, and assign their UID the approved role in the private collection.

One Firestore transaction checks the current staff grant and version, updates the draft, applies any public change and creates its audit record under `eventDrafts/{slug}/history/{version}`. The workspace shows the most recent 20 entries. The private audit record stores the actor UID, email where available, operation, version and server timestamp. All event times are entered in Kampala time.

## Public event data

The application reads the default Firestore database using the Firebase client SDK in a server-only module. Firestore rules allow public reads of individual documents in `publicEvents`. Client writes and other collections have no allow rule. Everything written into a public document can be read directly, including any fields that the website does not display. Publish only information approved for the public website.

| Field | Type | Meaning |
| --- | --- | --- |
| Document ID | Lowercase hyphenated slug | Stable link, for example `sample-workshop` |
| title | Non-empty string | Published event name |
| description | Non-empty string | Public description, plain text |
| venue | Non-empty string | Public venue or delivery mode |
| startsAt | Firestore timestamp | Event start instant |

Drafts, registrations, member records and private online meeting links belong outside this collection. Removing a public document withdraws the detail page and listing. Legacy public-only entries remain accessible. Creating a new draft with an existing public-only slug is rejected to preserve its contents.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Tests exercise the event repository with the real Firebase SDK and simulated Firestore HTTP responses. For a live smoke check, use the emulator instructions above. Follow the seeded event link, open an unknown slug, and stop the emulator to check the unavailable state.

The integration suite signs in disposable users on the real local Auth and Firestore emulators. It covers authorised and denied actions, overlapping edits, public visibility and history.

```sh
firebase emulators:exec --only auth,firestore --project demo-iia-uganda "npm run test:integration"
```

For a browser check, build first, install Chromium with `npx playwright-core install chromium`, then run the following command. Alternatively set `CHROME_BIN` to an installed Chrome executable. The suite starts Next.js on port 3100, exercises the editor, publisher and unassigned roles, checks desktop and narrow layouts, and saves screenshots under `test-results/`.

```sh
firebase emulators:exec --only auth,firestore --project demo-iia-uganda "npm run test:browser"
```

## Migration profiling

The [sample exception report](docs/migration/sample-review.md) includes a fictional member CSV and a command for reviewing an anonymised export.

## Hosted configuration

For a Vercel preview, configure a development Firebase project with the rules in this repository. Set `FIREBASE_PROJECT_ID` and `FIREBASE_API_KEY` to that project's ID and Firebase web API key. Leave both emulator host variables unset on Vercel. Staff operations require server-side Firebase Admin credentials using application default credentials or the paired `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` secret variables for the configured project. Scope the service account to Firestore data access and Firebase Authentication user lookup. Keep its private key exclusively in server-side secrets. Use a separate Firebase project for production. This public read path uses no service account. Deploying Firebase rules and provisioning a Vercel environment are separate operations.
