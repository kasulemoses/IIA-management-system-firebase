# IIA Uganda management system

The public event directory and staff publishing workspace use Next.js App Router, TypeScript, Tailwind CSS and Cloud Firestore. The homepage opens the next 20 published events in chronological order. Each event has a stable URL under `/events/[slug]`. Times are displayed in Africa/Kampala.

## Run locally

Use Node.js 24, npm, the Firebase CLI and a Java runtime supported by your Firebase CLI.

```sh
npm ci
cp .env.example .env.local
firebase emulators:start --only auth,firestore,storage --project demo-iia-uganda
```

In another terminal, from the same directory, run:

```sh
node scripts/seed-demo.mjs
node scripts/seed-staff.mjs
npm run dev
```

Open http://localhost:3000/events. The seed creates one fictional event for tomorrow, always in the local emulator. Re-running it updates the same document. Start with an empty emulator to see the empty calendar.

## Staff access

Staff sign in at `/staff` with named Firebase Authentication accounts. A Firebase login alone confers nothing: access comes from the private `staffAccess/{uid}` document, written only by server code.

Administrators assign **roles**; the code checks **permissions**. The mapping lives in `src/features/access/model.ts`:

| Role | Permissions today |
| --- | --- |
| System administrator | Manage staff access, read activity |
| Management / Council | Draft and publish events, view registrations, approve payments, read activity |
| Events officer | Draft and publish events, view registrations |
| Website editor | Draft events |
| Membership officer | Member import and register |
| Finance officer | View registrations, record payments |
| Check-in staff, Business development | None yet; permissions arrive with their features |

Each role grant has an optional end date (last day, Kampala time, up to 366 days), which is how an administrator delegates access for a set period. Expired grants are ignored without any clean-up job. Rules enforced on the server:

- A temporary administrator cannot grant the administrator role, nor any access that outlasts their own.
- Only a permanent administrator can remove administrator access. Nobody can remove their own, and the last permanent administrator cannot be removed or made temporary.
- Removing a role revokes the person's sessions, so it applies immediately.
- Giving access to an email without an account creates one with no password and shows a one-time password setup link to the administrator.

Every staff action is written to the private `activityLog` collection in the same transaction as the change (event drafts, publication and withdrawal; completed member imports; access grants and removals). Administrators and management read it under **Activity**.

For a new Firebase project, give the first permanent administrator access once from a trusted machine. The person must already have a Firebase Authentication account:

```sh
FIREBASE_PROJECT_ID=<project> npm run staff:bootstrap -- person@example.org
```

The script uses application default credentials or the `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` pair, and refuses to run when a permanent administrator already exists.

## Staff publishing

Open `/staff` and use a local account printed by the staff seed (`admin`, `events`, `editor` and `membership` at `example.test`). Re-running the seed rotates those demo passwords. Staff with the draft permission can create, edit and preview drafts. Staff with the publish permission can also publish the saved version or withdraw it. A draft edit leaves the previous public version visible until someone explicitly releases the change. Withdrawing removes the website listing and detail page. It has no effect on event cancellation policy.

One Firestore transaction checks the caller's current permissions and the draft version, updates the draft, applies any public change and writes both the per-event history (`eventDrafts/{slug}/history/{version}`) and the central activity record. The workspace shows the most recent 20 history entries. All event times are entered in Kampala time.

## Event registration and invoices

Each published event with tickets has a **Register** page at `/events/[slug]/register`. Visitors need no account. As IIA Uganda requested, people register first and pay later, and their place is held without a time limit.

One Firestore transaction (`src/features/registrations/service.ts`) does all of the following:
- checks the published event, its registration deadline and its capacity;
- refuses a second registration with the same email;
- confirms member tickets against the member register;
- writes the registration and, for a paid ticket, the invoice;
- updates the counters and queues the emails.

Two people competing for the last place cannot both get it; the integration suite tests this.

- **Member prices:** a member ticket requires an IIA membership number. The number must match an `active` entry in the imported register (`memberGlobalIds` → `members`).
- **Invoices:** numbered `INV-YYYY-NNNNNN` per Kampala calendar year. Each invoice is read through a private link (`/invoices/<token>`); only a SHA-256 hash of the token is stored. The page can be printed or saved as a PDF. Set the issuer lines and payment instructions with `IIA_INVOICE_DETAILS` and `IIA_PAYMENT_INSTRUCTIONS` until Finance confirms the format.
- **Free tickets** confirm immediately and have no invoice.
- **Email:** messages are queued in the `mail` collection, in the format the Firebase *Trigger Email from Firestore* extension reads. Install that extension with IIA Uganda's SMTP account to start sending. The participant gets the invoice link, and `IIA_NOTIFICATIONS_EMAIL` (if set) gets a notice. `SITE_URL` sets the address used in links.
- **Staff:** the **Registrations** workspace lists each published event's registrations, newest first, with payment status and invoice number. Events officers, finance officers and management can see it (`registrations.read`).

| Collection | Holds |
| --- | --- |
| `eventRegistrations/{slug}` | Registered count for capacity |
| `eventRegistrations/{slug}/entries/{sha256(email)}` | One registration: ticket snapshot, attendee, payment status, invoice number |
| `invoices/{number}` | Invoice lines, total, bill-to and status |
| `invoiceAccess/{sha256(token)}` | Link from a private invoice token to its invoice |
| `counters/invoices-{year}` | Next invoice sequence |
| `mail/{id}` | Outgoing email queue |

None of these collections can be read by browser clients.

## Payments and receipts

Payments made outside the system (MTN Mobile Money, Airtel Money, bank, cash or card) are confirmed in the staff **Payments** workspace. Every payment needs two different people (questionnaire §1.3):

1. **Recording.** A finance officer (`payments.record`) finds the invoice and records the method, the transaction reference, the amount and the date received. Nothing is marked paid yet.
2. **Decision.** A different person (`payments.approve`, held by management) approves or rejects the payment. The server refuses a decision by the person who recorded it, even if they hold both permissions. A rejection needs a reason.
3. **Approval** happens in one transaction: the invoice and registration become paid, an `RCT-YYYY-NNNNNN` receipt is issued, and the receipt link is emailed to the payer. The receipt page is `/receipts/<token>`; only a hash of the token is stored. It shows the invoice, payment method, transaction reference, date received, membership number (if any) and the staff member who confirmed it.

**Problems are flagged, not silently accepted** (§2.14):
- A payment is recorded but flagged when its amount differs from the invoice, the invoice is already paid or cancelled, or another payment for that invoice is awaiting approval.
- A flagged payment cannot be approved, only rejected with a reason.
- Every active administrator is emailed when a payment is flagged.
- A transaction reference that was already recorded (compared without case or spaces) is refused as a data-entry error. Rejecting a payment frees its reference so a corrected entry can be recorded.

Partial payments, refunds and unmatched money (paid without an invoice number) wait on IIA Uganda's answers to §2.10, §2.11 and §2.14.

Every record, approval and rejection is in the activity log.

| Collection | Holds |
| --- | --- |
| `payments/{id}` | Recorded payment, flags, recorder, decision and decider |
| `paymentReferences/{sha256(method, reference)}` | Lock that stops one transaction being recorded twice |
| `receipts/{number}` | Issued receipt |
| `receiptAccess/{sha256(token)}` | Link from a private receipt token to its receipt |
| `counters/receipts-{year}` | Next receipt sequence |

## Tickets and check-in

Every participant gets a ticket when they register, whether or not they have paid. The ticket link (`/tickets/<token>`) is shown after registration and included in the confirmation email. The page shows a QR code holding its own link. Only a hash of the token is stored, and the page is kept out of search engines.

The staff **Check-in** workspace lists events from a day before they start until a day after they end:
- **Scanning.** Desks scan with a handheld scanner, which types the link into the ticket box, or with the device camera. The camera uses the browser's built-in QR reader where it exists and [jsQR](https://github.com/cozmo/jsQR) elsewhere, so it works on iPhones too. The camera keeps scanning, so a queue moves without tapping.
- **Each ticket is admitted once.** A transaction checks the registration. A second scan, from any desk, shows when, where and by whom the person was admitted. Two desks scanning at the same moment admit the person once.
- **Unpaid places.** Places are held before payment (§9.5), so an unpaid ticket shows *Payment pending*. Check-in staff send the person to an events officer, who may admit them; the check-in records that payment was pending.
- **No QR code.** Desks search by name (word beginnings, accents ignored), full phone number or invoice number. Results show only the last three digits of the phone number.
- **Live count.** Every desk shows how many people are checked in, refreshed every 15 seconds and after each scan.
- **Mistakes.** The person who made a check-in, or an events officer, can undo it.

| Permission | Roles |
| --- | --- |
| `checkin.scan`: scan, search and admit paid or free tickets | Check-in staff, events officer |
| `checkin.manage`: admit unpaid tickets, undo anyone's check-in | Events officer |

Hired check-in companies and volunteers (§1, 6–10 per event) should be given **Check-in staff** with an end date, so their access ends after the event. Each check-in records the desk name, staff member and time, and appears in the activity log.

| Collection | Holds |
| --- | --- |
| `ticketAccess/{sha256(token)}` | Link from a private ticket token to its event registration |
| `eventRegistrations/{slug}/entries/{id}` | Adds `search` keys, `checkedIn` and `checkIn` (time, staff member, desk, whether payment was pending) |

Registrations made before tickets existed have no ticket link or search keys. There are no such registrations in production yet.

## Membership applications

Applicants start at **/apply** ("Join" in the site header). They enter their email and receive a one-time sign-in link; there is no password. The link brings them back to `/apply`. Opened in another browser, it asks which address it was sent to. The same link works for coming back to a saved draft.

The form saves on **Save and continue later**, and nothing is required until **Submit application**, which lists everything still missing. Documents upload straight away through a server action:

| Document | Required | Accepted |
| --- | --- | --- |
| Passport-size photo | Yes | JPEG or PNG, up to 2 MB |
| Highest academic certificate | Yes | PDF, up to 4 MB |
| Supervisor's reference letter | Yes | PDF, up to 4 MB |
| Professional certificates, CV | No | PDF, up to 4 MB |

The server checks each file's real type from its first bytes and stores it in Firebase Storage at `applications/{uid}/{kind}-{random}`. `storage.rules` denies all browser access, so only server code reads documents. Replacing or removing a document deletes the old file.

Submission runs in one transaction. It refuses an application whose email belongs to a member record (former members are reinstated instead). It then issues the joining-fee invoice (source `membershipApplication`), emails the applicant the invoice link, emails every active Membership officer and `IIA_NOTIFICATIONS_EMAIL`, and logs `application.submit`. After that the application can no longer be edited. When Management approves the invoice's payment, the application is marked paid and the income is counted under "Membership applications".

Set `IIA_APPLICATION_FEE_UGX` to the joining fee, confirmed as `500000` (UGX 500,000). Without it, applicants can save drafts but not submit.

## Reviewing applications

Submitted applications appear in the staff **Applications** workspace (Membership officers and Management) in four queues: To review, Awaiting approval, Returned to applicant, and Decided (last 90 days). Queues list the oldest first and flag applications waiting more than 7 days since their latest complete submission.

| Step | Who (permission) | What happens |
| --- | --- | --- |
| Review | Membership officer (`members.manage`) | Opens the answers and documents, ticks the checklist, keeps a private note |
| Return to applicant | Membership officer | The applicant is emailed the message and can edit and resubmit at `/apply`. The invoice stays the same |
| Recommend | Membership officer | Needs every check ticked. Management is emailed |
| Send back | Management (`members.approve`) | Returns a recommendation to the Membership office with a reason |
| Approve | Management, not the recommender | Needs the joining fee paid. Creates the member (`source: application`, IIA Uganda reference `IIAU-YYYY-NNNNN` as its source ID, status active; IIA Global issues the membership number later) with the applicant's email, and sends a welcome email |
| Do not approve | Management | The applicant is emailed the reason. An unpaid invoice is cancelled; a paid one stays paid and Finance officers are emailed to refund it |

Each step runs in one transaction with its activity log entry and emails, and is added to the application's history. Reviewers open documents through `POST /staff/application-document`, which needs their sign-in token and returns the file's bytes; there is never a public link. **Download for IIA Global (CSV)** lists approved members not yet sent and marks them sent; tick "Include members sent before" to download everyone again without marking anything.

## Subscriptions and renewals

The membership year runs from 1 June to 31 May (named like `2026/27`). In the member portal, a member sees the subscription they can pay for now:

| Member | Offered |
| --- | --- |
| Not paid for the current year (including new and imported members without a date) | The current year |
| Paid for the current year | Nothing until 1 April, then the coming year |
| Paid through 31 May more than 2 years ago | The current year plus the reactivation fee |
| Suspended or cancelled | Nothing; they contact the Membership office |

**Renew** creates one invoice per member per year (`subscriptions/{memberId}-{yearStart}`, invoice source `subscription`), emails it, and opens it. Asking again reopens the same invoice with a fresh private link. When Management approves the payment, the same transaction moves the member's `paidThrough` to 31 May of that year (never backwards), makes an expired member active, and counts the income as "Membership subscriptions". Fees default to the confirmed UGX 450,000 and 200,000 and can be changed with `IIA_SUBSCRIPTION_FEE_UGX` and `IIA_REACTIVATION_FEE_UGX`.

### Renewal run, reminders and grace

After 31 May an unpaid member keeps their benefits for a 3-month grace period (to 31 August); the portal shows "Renewal overdue" and when grace ends. A daily run (`src/features/subscriptions/renewal-run.ts`):

- marks active members expired, and emails them, once their paid-through date plus 3 months has passed;
- between April and August, emails active members still paid only to 31 May one reminder per stage: 1 April, 15 May, 1 June and 1 August. Stages sent are kept in `renewalReminders/{memberId}-{year}`, so running twice a day, or missing days, never sends duplicates;
- records the outcome in `renewalRuns/latest` and the activity log.

Vercel Cron calls `GET /api/cron/renewals` daily at 05:00 UTC (08:00 in Kampala), as set in `vercel.json`. The route refuses every request unless `CRON_SECRET` is set (16 characters or more) and sent as `Authorization: Bearer …`, which Vercel does for cron jobs. The Membership office can also run it from **Members > Renewals > Run now**; Management sees the figures only.

### Certificates of attendance and CPD

`src/features/certificates/` issues a certificate to every participant who attended a published event and whose ticket is paid or free. In-person participants must be checked in at a desk; online participants count as attended once paid (confirmed). A certificate is issued only once the event has ended. Vercel Cron calls `GET /api/cron/certificates` daily at 05:30 UTC, which covers events that ended in the last 400 days so late payers are picked up. The events team (`events.publish` or `checkin.manage`) can also press **Issue certificates now** in the event report, where anyone who can read registrations sees issued, waiting-for-payment and due counts.

- Each certificate is `certificates/{CERT-YYYY-NNNNNN}`, with a fixed copy of the name (the registration's certificate name), event, dates and CPD hours.
- `certificateKeys/{slug}__{registrationId}` makes a second issue impossible.
- The participant is emailed a private link (`certificateAccess/{sha256(token)}`).
- `/verify` checks certificates and letters by number and code.
- The member portal shows CPD hours per calendar year, from certificates and from imported past attendance that recorded hours.

Both cron routes share `cronAuthorised` (`src/lib/cron.ts`) and need `CRON_SECRET`.

### Statement reconciliation

Under **Payments > Reconcile a statement**, a Finance officer uploads a CSV export of an MTN, Airtel or bank statement (up to 2 MB and 5,000 lines; `src/features/reconciliation/`). The header row is found by name within the first 20 lines, so account summaries above it are skipped. Recognised columns are listed in `columnAliases` in `model.ts`: a date, a transaction reference and an amount (or credit) are required, and a debit column, payer and narration are optional. Dates are read day first. Money out (debits, negative amounts) is left out, and unreadable lines are listed with their line number.

Each incoming line is matched without changing anything:

| Result | When |
| --- | --- |
| Already recorded | A payment with this method and reference exists (`paymentReferences`) |
| Matches an invoice | The line quotes an unpaid invoice number and the amount equals its total |
| Possible match | No invoice quoted, and exactly one unpaid invoice of that amount shares a distinctive name word with the payer (common words such as Ltd, Deposit or Payment do not count) |
| Needs checking | The quoted invoice is paid, cancelled, has a pending payment, or has a different total |
| No invoice found | None of the above |

Matches are ticked; the officer can tick other lines and type or correct invoice numbers. **Record** reads the file again on the server, so amounts, dates and references come from the statement, and records each line through the same code as a hand-entered payment (`recordPaymentAs`): duplicate references are refused, problems are flagged, and each payment awaits Management's approval. The preview also lists payments recorded for that method within the statement's dates that the statement does not show.

### Letters of good standing

A member who is active and paid up today can get a letter from the portal (`src/features/letters/`). Each letter (`letters/{GS-YYYY-NNNNN}`) records the holder's name, Global ID and category as on the day, the addressee, a 10-character verification code and `validUntil` (the paid-through date). The member opens it through a private link (`letterAccess/{sha256(token)}`, like receipts) as a printable page with a QR code.

`/verify?letter=…&code=…` is public. The number and code must both match, and any mismatch gets the same "no letter matches" answer. It reports **Valid**, **Expired** (after `validUntil`) or **Withdrawn** (withdrawn by staff, or the member since suspended or cancelled). The Membership office withdraws letters with a reason from Members > Letters of good standing; Management can view them. The signatory is set with `IIA_LETTER_SIGNATORY_NAME` and `IIA_LETTER_SIGNATORY_TITLE`.

**Before switching on the schedule in production**, check imported paid-through dates: the first run expires every active member whose date plus 3 months has passed.

## Staff overview

Staff open on **Overview** (questionnaire §11). Each section appears only for roles allowed to see it, and figures are read when the page opens (**Refresh** reloads them).

| Section | Shown to (permission) | What it shows |
| --- | --- | --- |
| Membership | Membership officer, Management (`members.manage`, `members.approve`) | Members by status; active members whose paid-through date falls within 60 days; import rows to review and profile changes (Membership), corrections awaiting approval (Management) |
| Payments and income | Finance, Management (`payments.*`, `finance.read`) | Payments awaiting approval and how many are flagged. With `finance.read`: income confirmed today, this month and this calendar year, and this year by category and payment method |
| Upcoming events | Registrations readers (`registrations.read`) | The next 8 published events with registrations and places left |
| Recent activity | Administrators, Management (`activity.read`) | The latest 8 activity log entries |

Check-in staff and website editors have no overview and open on their own workspace. Each section has a button into the workspace where the work is done.

Income is counted when Management approves a payment: the approval adds the amount to `incomeDays/{YYYY-MM-DD}` (Kampala date) by category and method in the same transaction as the receipt, so the overview reads at most one document per day of the year. Receipts now record their income `category`. Imported ERP history is not counted as income.

## Staff reports

**Staff → Reports** (questionnaire §11.1). Choose a report and its options, then **Show report**. Every report can be downloaded for Excel (UTF-8 CSV with a byte-order mark, like the attendee list) and printed or saved as PDF from the browser; the print layout leaves out the options and workspace tabs and adds an IIA Uganda heading.

| Report | Who (permission) | Options | Contents |
| --- | --- | --- | --- |
| Member list | Membership, Management (`members.manage`, `members.approve`) | All members or one status | Totals by status, members by category, largest organisations, and every member with contact details and paid-through date |
| Expiring memberships | Membership, Management | 30, 60 or 90 days ahead | Active members past their paid-through date, those expiring in the window, and how many have no paid-through date |
| Payments received | Finance, Management (`finance.read`) | From and to dates, up to 366 days | Total, by category, by method and by month, and every receipt issued in the period |
| Events | Registrations readers (`registrations.read`) | From and to dates, up to 366 days | Published events starting in the period with registrations, check-ins, paid and awaiting payment; money received for `finance.read` only |

- Downloads of the member list, expiring memberships and payments are recorded in the activity log, because they contain personal or financial details. Spreadsheet formulas in names are neutralised in every download.
- Payments are dated by when they were approved and the receipt issued. Receipts issued before categories were recorded take theirs from the invoice.
- One report reads at most 5,000 members, 10,000 receipts or 100 events, and asks for a narrower choice beyond that. Withdrawn events are not included.

## Event reports

In the staff **Registrations** workspace, each event has a **Report** view and an attendee list download. Anyone with `registrations.read` can open them: events officers, finance and management. The report is worked out from the registrations when it is opened, so it is always current:
- **Totals:** registered (against capacity), paid, awaiting payment, free tickets, checked in, and in-person participants not yet checked in. These become *No-shows* once the event has ended. Online participants are counted separately because they do not pass a desk.
- **Breakdowns:** by ticket type, verified members against non-members, and the ten largest organisations. Organisation names are grouped regardless of capitals and spacing.
- **Income** (`finance.read`, Finance and Management only, §11.3): amounts invoiced, received through approved receipts, and outstanding, with received money split by payment method.
- **Print:** the report prints without the workspace controls.

**Download attendee list (Excel CSV)** saves every registration with contact details, ticket, payment, invoice, receipt, registration time and check-in time and desk:
- Excel opens it directly; it has a byte-order mark, so accented names stay intact.
- Times are Kampala time.
- A value starting with `=`, `+`, `-` or `@` is prefixed with an apostrophe so it cannot run as a formula. Phone numbers beginning `+256` therefore show a leading apostrophe.
- Each download is recorded in the activity log with who made it, because the file holds personal data.

Session and CPD attendance, refunds and cancellations will join the report with those features. Excel (.xlsx) and PDF exports across all reports belong to Phase 3.

## Public event data

The application reads the default Firestore database using the Firebase client SDK in a server-only module. Firestore rules allow public reads of individual documents in `publicEvents`. Client writes and other collections have no allow rule. Everything written into a public document can be read directly, including any fields that the website does not display. Publish only information approved for the public website.

| Field | Type | Meaning |
| --- | --- | --- |
| Document ID | Lowercase hyphenated slug | Stable link, for example `sample-workshop` |
| title, description | Non-empty strings | Published name and plain-text description |
| format | `inPerson`, `online` or `hybrid` | Delivery format |
| venue | String | Venue name and address; may be empty for online events |
| startsAt, endsAt, registrationClosesAt | Firestore timestamps | Event schedule; entered in Kampala time |
| cpdHours | Number | CPD hours, in half hours; 0 when not applicable |
| capacity | Integer or null | Maximum participants; null means no limit |
| tickets | Array of `{ id, name, audience, priceUgx }` | `audience` is `member`, `nonMember` or `everyone`; prices are whole shillings, 0 is free |
| contact | `{ name, email, phone }` | Optional event contact |
| terms | String | Optional terms and conditions |

The online joining link is stored only in the private draft and is never copied here. Events published before these fields existed show with neutral defaults (in person, no end time, prices to be announced) until they are republished.

Drafts, registrations, member records and private online meeting links belong outside this collection. Removing a public document withdraws the detail page and listing. Legacy public-only entries remain accessible. Creating a new draft with an existing public-only slug is rejected to preserve its contents.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Tests exercise the event repository with the real Firebase SDK and simulated Firestore HTTP responses. For a live smoke check, use the emulator instructions above. Follow the seeded event link, open an unknown slug, and stop the emulator to check the unavailable state.

The integration suite signs in disposable users on the real local Auth and Firestore emulators. It covers authorised and denied actions, overlapping edits, public visibility, history, staff access grants, delegation limits, revocation and the activity log.

```sh
firebase emulators:exec --only auth,firestore,storage --project demo-iia-uganda "npm run test:integration"
```

For a browser check, build first, install Chromium with `npx playwright-core install chromium`, then run the following command. Alternatively set `CHROME_BIN` to an installed Chrome executable. The suites start Next.js on ports 3100 to 3119. They exercise event publishing, staff access, registration, payments, check-in, event reports, the member register, the member portal, profile updates, history imports, the staff overview, staff reports, membership applications and their review, subscription renewals and letters of good standing, statement reconciliation, and certificates of attendance with several roles, including camera scanning through Chrome's fake camera. They check desktop and narrow layouts and save screenshots under `test-results/`.

```sh
firebase emulators:exec --only auth,firestore,storage --project demo-iia-uganda "npm run test:browser"
```

## Member register and migration

Members are imported into the register from IIA Global, EMiCros ERP or Hostalite exports in the staff **Members** workspace.

**Import file.** A CSV with `source_record_id`, `global_member_id` and `member_status`. It may also have `full_name`, `email`, `phone`, `organisation`, `category` and `paid_through` (the last day of the latest paid June–May year, `YYYY-MM-DD`). It can be up to 2,000 rows and 1 MiB. Column names ignore case, and other columns are ignored.

**Statuses.** Source labels map to four statuses:

| Status | Labels it covers |
| --- | --- |
| Active | active, current, paid, paid up, good standing |
| Expired | inactive, expired, lapsed, unpaid |
| Suspended | suspended |
| Cancelled | cancelled, resigned, former, withdrawn |

Any other label is set aside for review. Only *Active* gives member prices. Membership should confirm the mapping with each source owner.

**Preview, then import.** The preview changes nothing and shows each row as *ready*, *already present* or *set aside*. Importing then works in chunks of 100 and can be resumed if interrupted:
- **Ready** rows are added.
- **Already present** rows are skipped.
- **Set aside:** nothing in the register is overwritten. These rows go to the review list:
  - missing or repeated identifiers;
  - unmapped statuses;
  - invalid email, phone or dates;
  - a Global ID or email already belonging to another member;
  - a record that differs from the register.

**Review with two people** (§1: data corrections need a second person):
1. The Membership officer (`members.manage`) either corrects a row or leaves it out with a reason. A correction is checked against the register at once. A member may be accepted without a Global ID while awaiting IIA Global registration.
2. Management (`members.approve`) approves the correction or sends it back with a reason. The proposer can never approve their own correction.
3. Approval adds the member, or updates an existing one, and moves its Global ID and email links.

Every step is in the activity log.

**Register.** Membership and Management can search it by name (word beginnings), email or Global ID.

| Collection | Holds |
| --- | --- |
| `members/{sha256(source, sourceId)}` | Member details, `search` keys and where they came from |
| `memberGlobalIds/{sha256(globalId)}` | Link used to verify member prices at registration |
| `memberEmails/{sha256(email)}` | Link that matches a member to their portal sign-in |
| `memberImports/{sha256(source, file)}` | Import progress and totals |
| `memberExceptions/{importId}-{row}` | A set-aside row, its proposed correction and the outcome |

## Member portal

Members sign in at `/portal` with their email address, with no password:
1. They enter the email IIA Uganda holds for them. If it is in the register (`memberEmails`), a sign-in link is queued in the `mail` outbox. The page gives the same answer for any address, so nobody can use it to find out who is a member. One link is sent per address per minute (`portalSignIn/{sha256(email)}`).
2. The link opens `/portal` and signs in. The one-time code is removed from the address bar straight away. If the link is opened on another device or browser, the member confirms the address it was sent to first. Used or expired links ask for a new one.
3. The portal shows **membership status first** (§6.1), then their details (Global ID, category, contact details, paid-through date) and their event registrations. **Ticket**, **Invoice** and **Receipt** issue a fresh private link to that document; earlier links keep working.

Only a verified email is accepted, and the member record's email must still match the link. Registrations appear only if they were made with the same email as the register. A signed-in address with no member record sees *No membership found*.

**Updating details.** **Edit details** in the portal lets members change:
- **Phone and organisation:** saved at once.
- **Name and email:** sent to the Membership officer first, because the name is printed on certificates and the email is the member's sign-in.
  - A new email must be confirmed from its inbox first. The link works for 24 hours.
  - The request then appears under **Profile change requests** in the staff Members workspace. The Membership officer (`members.manage`) approves it or turns it down with a reason the member sees. Management can see the list but not decide.
  - Approval updates the register and its search, and moves the member's sign-in link to the new email. Both the old and new addresses are emailed.
  - Nobody reviews a change to their own record. A member has one name or email request open at a time and can withdraw it.

Category, status, Global ID and paid-through date stay with IIA Uganda. Every applied change is kept in `members/{id}/history`, and staff decisions are in the activity log. A later import row that differs from an updated record is set aside for review, never overwritten.

| Collection | Holds |
| --- | --- |
| `profileRequests/{memberId}` | The member's latest name or email request: changes, state, confirmation, decision |
| `members/{id}/history/{id}` | Each applied change, who made it and when |

Production set-up in the Firebase console:
- Enable **Email link (passwordless sign-in)** under Authentication → Sign-in method.
- Add the site's domain to **Authorized domains**.
- Set `SITE_URL` so links point to the site, and send the `mail` outbox (see *Event registration and invoices*).

## Payment and attendance history

History from the old systems (§7) is imported from CSV exports. It is a record of what happened: it never marks a current invoice paid or changes a member's status.

| Import | Where | Who | Required columns | Optional columns |
| --- | --- | --- | --- | --- |
| EMiCros ERP payments | Staff → Payments | Finance officer (`payments.record`) | `erp_reference`, `paid_on`, `amount_ugx`, `purpose` | `global_member_id`, `email`, `payer_name`, `method`, `period`, `notes` |
| Hostalite past attendance | Staff → Members | Membership officer (`members.manage`) | `event_title`, `event_date`, `full_name` | `email`, `global_member_id`, `organisation`, `attended` (yes/no/blank), `cpd_hours` |

- **Preview first:** the preview changes nothing. It counts new rows, rows already imported, rows with problems (each listed with its reasons) and rows not yet linked to a member. Dates are `YYYY-MM-DD`; amounts are whole shillings (`150,000` and `UGX 150000` are accepted). Up to 5,000 rows and 2 MiB per file.
- **Import once:** each ERP reference, and each person at each event (by event title and date, then email, Global ID or name), is stored once. Importing the same file again adds nothing. A row that differs from what was imported before is reported, never overwritten. Rows with problems are skipped; fix them in the export and import the file again.
- **Resumable:** imports run in chunks of 250 and resume from where they stopped if interrupted.
- **Linking to members:** a row with a Global ID belongs to the member with that Global ID; a row without one is matched by email. Rows that match nobody yet are still kept and appear in the member's portal once that member is in the register.
- **Portal:** members see **Payment history** and **Past events** under their events, shown only when there is something to show.
- Each completed import is in the activity log.

| Collection | Holds |
| --- | --- |
| `erpPayments/{sha256(reference)}` | One ERP payment, with `globalId` / `matchEmail` for linking |
| `pastAttendance/{sha256(event, date, person)}` | One person's attendance at a past event |
| `historyImports/{sha256(kind, file)}` | Import progress and totals |

## Migration profiling

The [sample exception report](docs/migration/sample-review.md) includes a fictional member CSV and a command for reviewing an anonymised export.

## Hosted configuration

For a Vercel preview, configure a development Firebase project with the rules in this repository. Set `FIREBASE_PROJECT_ID` and `FIREBASE_API_KEY` to that project's ID and Firebase web API key. Leave the emulator host variables unset on Vercel. Application documents use the project's default Storage bucket, or `FIREBASE_STORAGE_BUCKET`; deploy `storage.rules` with the other rules, and give the service account object access to that bucket. Set `IIA_APPLICATION_FEE_UGX=500000` (the confirmed joining fee) in each environment that takes applications. Staff operations require server-side Firebase Admin credentials using application default credentials or the paired `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` secret variables for the configured project. Scope the service account to Firestore data access and Firebase Authentication user lookup. Keep its private key exclusively in server-side secrets. Use a separate Firebase project for production. This public read path uses no service account. Deploying Firebase rules and provisioning a Vercel environment are separate operations.
