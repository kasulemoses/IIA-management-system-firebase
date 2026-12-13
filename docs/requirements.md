# IIA Uganda system — requirements baseline

Source: *IIA Uganda Enhanced System Requirements Questionnaire v2* (prepared by Ropa Tech Solutions, completed by Bridget Namakula, Manager Business Development). This file records what IIA Uganda answered, the rules we derive from it, and the questions still open. Update it when IIA confirms an open item.

Status legend: **Confirmed** = answered in the questionnaire. **Assumed** = our working default until IIA confirms. **Open** = must be asked before the affected feature ships.

## 1. Users, roles and approvals

| Role | Person (today) | Can do |
| --- | --- | --- |
| System administrator | Bridget Namakula | Staff accounts, settings, time-limited delegation |
| Membership officer | Enock Segayi | Review applications, member records |
| Finance officer | Naswiba Nakiyemba | Confirm payments, invoices, offline payments, finance reports |
| Events officer | Sulaiman Nsubuga | Create events, manage registrations |
| Check-in staff / volunteers | Hired company or volunteers (6–10 per event) | Scan tickets only |
| Management / Council | Bridget Namakula | Reports, final approvals |
| Website editor | BN, SN, ES | Pages, news, announcements |
| Business development | — | Membership categories, fees, renewal rules |

- **Confirmed:** ~4 staff users; role-based access; individual named accounts.
- **Confirmed:** second-person approval (maker–checker) for payments/refunds, membership approvals, fee changes/discounts and data corrections. Final authority for approvals, refunds, fees and event cancellation: Bridget Namakula.
- **Confirmed:** an administrator can delegate system management to another staff member *for a specified period* → time-bound role grants.
- **Confirmed:** important actions are recorded with staff name, date and time (audit log).
- **Confirmed:** membership data visible to Membership and Management; financial reports to Finance and Management.
- **Open:** MFA policy (suggest: all staff, mandatory for admin and finance). PDPO registration status. Record retention period.

## 2. Money

| Item | Fee (UGX) | Collected online |
| --- | --- | --- |
| Annual subscription (Professional) | 450,000 | Yes |
| Joining / application fee | 500,000 (confirmed; supersedes 50,000 in §2) | Yes |
| Reinstatement / reactivation | 200,000 (plus 450,000 subscription) | Yes |
| Annual conference | 1,500,000 member / 1,600,000 non-member | Yes |
| Training / CPD | Varies per event | Yes |
| Webinars | Sometimes free | Yes |
| Letter of good standing | Required; free (confirmed in Phase 5) | Yes |
| Donations | Include | Yes |
| Exam fees | Not collected locally | No |

- **Confirmed:** no late penalty, no discounts or waivers, no refunds (cases go to Finance directly).
- **Confirmed:** Finance can export MTN, Airtel and bank statements to Excel/CSV → statement import and reconciliation is feasible.
- **Confirmed:** duplicated, under/over-paid, reversed or unmatched payments notify the administrator.
- **Confirmed:** "payment confirmation / receipt" is sent *after Finance approval*.
- **Open, conflicting:** §2.4 says *invoice only*, but §12 asks for receipts after Finance approval. Assumed: invoice before payment, receipt after Finance confirmation. Receipt format, TIN and EFRIS requirements Open.
- **Open:** currencies (assumed UGX only), who pays processing charges, instalments, multi-item checkout, one invoice for an organisation's employees, how third-party payments are linked (assumed: payer quotes invoice number; Finance links manually as fallback).
- **Wish:** card gateway (to be discussed with third parties), MTN/Airtel USSD with preset amounts.

## 3. Membership

- **Confirmed:** only Professional category answered (joining 500,000 / annual 450,000). Other categories Open. One category per person; no category changes.
- **Confirmed:** membership year runs **June to May**.
- **Confirmed:** membership numbers are issued by **IIA Global**, not by this system. Approved applicants are uploaded to the IIA Global database. The system stores an internal ID and links the Global ID when it is known.
- **Confirmed:** eligibility — at least 1 year experience and a reference from a supervisor or IIA Uganda member.
- **Confirmed:** members may cancel or suspend themselves; no refund.
- **Confirmed:** lapsed more than 2 years → reactivation fee (200,000) on top of 450,000. Former members contact the Institute to be reinstated rather than reapplying.
- **Open:** pro-rating for mid-year joiners, activation trigger (approval, payment or both), grace period, reminder schedule and channels, what happens after grace, card/certificate reissue.

### Application

- **Confirmed pain points:** better application experience, PDF document upload, **invoice generated on application**, **email IIA on each completed application**.
- **Confirmed:** photo attachment; "forgot member ID" option for returning members; highest academic certificate; one supervisor reference.
- **Confirmed:** incomplete applications are returned by email for completion (not a new application).
- **Confirmed:** target turnaround 7 days from application.
- **Open:** which fields are mandatory, declarations wording, account-first vs form-first, review stages, rejection handling, file size limits, save-and-resume window, HR/staff submitting on behalf of applicants.

## 4. Member portal

- **Confirmed:** most visible after login — membership status and member details.
- **Assumed from suggested features:** status/expiry, renew and pay, application progress, payment history with invoices/receipts, digital card with QR verification, good-standing letter, profile update, event tickets and QR codes, attendance certificates, CPD, notices.
- **Confirmed:** a letter of good standing confirms annual subscription paid and adherence to the Code of Ethics.
- **Confirmed:** student membership portal requested (§16.7).
- **Assumed (slice 3):** members change phone and organisation themselves. Name and email changes need the Membership officer's approval, and a new email is confirmed from its inbox first. Category, status, Global ID and paid-through date are changed by IIA only.
- **Open:** confirm the profile-change approval rules above, expired-member access (assumed: log in to renew and view history), member directory.

## 5. Events

- **Main events:** Board & Audit Committee Workshop (Marriott Kampala) and Annual Internal Audit Conference (Speke Resort Munyonyo), usually April or May. Capacity typically 1,000+. AFIIA Conference planned for 2029.
- **Confirmed pain points:** apply for all events efficiently, upload events efficiently, link events directly to the website, member vs non-member pricing.
- **Confirmed:** participants **register first and may pay later**; places are held indefinitely. No refunds, cancellations or transfers in the system — handled by Finance.
- **Confirmed:** reminders periodically (about every 3 days); exact schedule to be agreed.
- **Confirmed:** SMS tickets risk duplication unless each ticket has a unique verifiable code.
- **Confirmed:** certificates issued automatically after the event **only to fully-paid participants**; unpaid participants must pay first (and go through management). CPD hours added after successful payment.
- **Confirmed:** check-in by hired company or volunteers, 6–10 people → multiple desks, scan-only role.
- **Open:** member-price eligibility (assumed: active paid-up members only), participant fields, group bookings, capacity/waiting list, walk-ins, venue internet and offline check-in, multi-day sessions, private events.

## 6. Notifications

- Email for all lifecycle messages; SMS via existing **AfroSMS** account (credentials to be shared securely, never in the repository).
- Birthday emails to members requested.
- Announcements approved and edited by management before sending to all members.

## 7. Data migration and integrations

| Records | Approx. | Current location |
| --- | --- | --- |
| Active members | 800 | IIA Global (local register incomplete) |
| Expired / inactive | 200 | — |
| Total ever registered | 1,000 | — |
| Past event attendees | — | Hostalite events app |
| Payments | — | EMiCros ERP (most accurate financial source) and paper |
| CPD / training | — | Local files and events app (unreliable) |

- **Confirmed:** migrate everything; members update their own information afterwards.
- **Confirmed:** integrate with the **EMiCros ERP** and automated email; payment gateway to be discussed.
- **Confirmed lesson:** the old setup is many small disconnected systems; Finance must re-key data in several places. One system of record is the core goal.

## 8. Priorities (1 = highest)

| Area | Priority |
| --- | --- |
| Event creation and registration | 1 |
| Event payment, tickets and check-in | 1 |
| Member portal / dashboard | 1 |
| Staff dashboard and reports | 1 |
| Migration of existing records | 1 |
| Membership applications and approvals | 2 |
| Membership billing and renewals | 2 |
| CPD and certificates | 3 |

Later: training and certification portal (including tutors), procurement and job adverts, internal audit advisory services.

## 9. Delivery phases

| Phase | Scope |
| --- | --- |
| 0. Foundation | Git and CI, dependency health, unified role model with time-limited delegation, maker–checker approvals, audit log, staff and public app shell, design tokens |
| 1. Events | Full event model and public pages, ticket types with member/non-member pricing, registration (pay later, group), invoices, Finance payment confirmation, QR tickets, multi-desk check-in, event reports |
| 2. Members and migration | Member accounts and portal, profile updates, import from IIA Global / ERP / Hostalite with exception review |
| 3. Staff dashboard and reports | Membership, finance and event dashboards, Excel/PDF exports |
| 4. Applications | Online application with PDF uploads, invoice on submission, staff alert email, reviewer checklist, return for correction, approval, IIA Global export |
| 5. Billing and renewals | June–May year, renewal invoices, reminders, grace and expiry, reactivation, good-standing letters, statement reconciliation |
| 6. CPD, certificates and integrations | Attendance certificates for paid attendees, CPD records, SMS via AfroSMS, EMiCros ERP sync, payment gateway |

### Phase 0 status

Done: git baseline, Firebase JS SDK 13 upgrade, role → permission model with time-limited grants and delegation limits, staff access workspace, central activity log, first-administrator bootstrap script.

Moved to the first feature that needs it: the two-person approval (maker–checker) workflow. It will be built with Finance payment confirmation in Phase 1, so its first use is tested end to end rather than built speculatively. The shared staff and public app shell is likewise built with the Phase 1 event pages.

### Phase 1 progress

- Slice 1 (PR #2): event details, member and non-member tickets, capacity, CPD hours.
- Slice 2 (PR #3): registration with pay-later invoices, staff registrations list.
- Slice 3 (PR #4): Finance payment confirmation with two-person approval, flags for problem payments, receipts. This completes the two-person approval workflow deferred from Phase 0.
- Slice 4 (PR #5): QR tickets for every registration and multi-desk check-in. It covers a scan-only role, handheld and camera scanning, one admission per ticket, search by name, phone or invoice, live counts and undo.
  - **Assumed:** unpaid participants are admitted only by an events officer.
  - **Assumed:** check-in opens a day before the event and closes a day after it ends.
  - **Still open:** walk-ins, offline check-in for venues without internet, and per-session check-in for multi-day events (§9).
- Slice 5 (PR #6): event reports (§10.7). It covers registered, paid, unpaid and checked-in totals, no-shows, tickets, members against non-members, and organisations. It adds income by payment method for Finance and Management (new `finance.read` permission, §11.3) and an attendee list download for Excel, with each download logged. This completes Phase 1.
  - **Still to come:** session/CPD attendance and refunds or cancellations, which follow those features.

### Phase 2 progress

Phase 2 is planned in four slices:
1. Member records and migration review.
2. Member accounts and portal.
3. Profile updates.
4. ERP payment history and Hostalite past-attendee imports.

- Slice 1 (PR #7): member records with contact details, category and paid-through date, and a fixed status list (active, expired, suspended, cancelled). It also adds an import that never overwrites, and a review list where Membership corrects or leaves out set-aside rows, with Management approving corrections (two-person rule for data corrections, §1). Staff can search the register by name, email or Global ID.
  - **Assumed:** the mapping of source status labels, to be confirmed with each source owner.
  - **Assumed:** Management approves member data corrections.
- Slice 2 (PR #8): member portal with passwordless email-link sign-in for addresses in the register. It shows membership status first (§6.1), member details, and the member's event registrations with ticket, invoice and receipt links.
  - **Assumed:** members sign in with the email held in the register. A member without one, or with an outdated one, asks IIA Uganda to update it.
  - **Assumed:** event registrations are matched to the member by email address.
  - **Still to come:** profile updates (slice 3), payment history from the ERP (slice 4), and renewals, digital card and good-standing letters in Phase 3.
- Slice 3 (PR #10): profile updates from the portal.
  - Phone and organisation change at once.
  - Name and email go to the Membership officer, a new email being confirmed from its inbox first.
  - Each applied change is kept in a history, staff decisions are in the activity log, and the member is emailed the outcome.
  - **Assumed:** the requester and the Membership officer count as the two people for these corrections (§1), so no further approval is needed.
- Slice 4 (PR #11): history from the old systems (§7). Finance imports EMiCros ERP payment history and Membership imports Hostalite past event attendance, each with a preview, problem rows listed, and safe re-imports. Members see their payment history and past events in the portal. This completes Phase 2.
  - **Assumed:** imported history is a record only. It does not mark current invoices paid, change membership status or paid-through dates, or award CPD (CPD records belong to Phase 6).
  - **Assumed:** a Global ID links a row to a member before an email does.
  - **Open:** the exact export layouts from EMiCros ERP and Hostalite. The importers expect the columns listed in the README; a sample export from each would confirm the mapping.

### Phase 3 progress

Phase 3 is planned in two slices:
1. Staff overview: membership, finance and event dashboards (§11).
2. Reports with Excel and PDF exports (§11.1): member list, members by category and employer, new members, expiring memberships, payments by type, period and method, and event registrations, attendance and revenue.

- Slice 1 (PR #12): the staff overview, the first screen staff see. It covers members by status, memberships expiring within 60 days, waiting review and approval work, payments awaiting approval, income today, this month and this year by category and method, upcoming events with places left, and recent activity. Each section is limited by role (§11.3).
  - **Assumed:** income counts a payment on the day it is approved, and "year" is the calendar year. Finance may prefer the date money was received, or the June–May membership year.
  - **Assumed:** income categories are fixed in code (only event registrations exist today). §11 asks for categories Finance can edit; that follows with membership fees in Phase 5.
  - **Assumed:** "expiring soon" means active members whose paid-through date is within 60 days.
  - **Added in Phase 4:** applications to review, awaiting approval and returned for correction.
- Slice 2 (PR #13): staff reports (§11.1) covering the member list, expiring memberships, payments received and events, each viewable on screen, downloadable for Excel and printable or savable as PDF. Downloads with personal or financial data are logged. This completes Phase 3.
  - **Assumed:** a CSV that opens in Excel meets "Excel export", and the browser's print-to-PDF meets "PDF export". A formatted .xlsx workbook or server-generated PDF can follow if IIA needs them.
  - **Not yet possible:** members by sector or district (not recorded), new members by month (the register has no joining date), renewals, applications and approval time (Phases 4–5), bank and mobile money reconciliation (Phase 5), and CPD hours (Phase 6). Each report follows the feature that records its data.
  - **Open (§11.2):** which reports Council and IIA Global need regularly, and in what layout.

### Phase 4 progress

Phase 4 is planned in two slices:
1. Applying: an applicant account by email link, an application form that saves as you go, PDF and photo uploads, declarations, and on submission a joining-fee invoice, a confirmation to the applicant and an alert to IIA (§3, §4).
2. Reviewing: reviewer checklist, return for correction by email, approval by a second person, rejection with a reason, creating the member record and welcome email, and the IIA Global export.

- Slice 1 (PR #14): online applications at `/apply`. Anyone signs in with an emailed link (no password), fills in the form in sections, saves and returns later, uploads documents, and submits. Submission issues the joining-fee invoice, emails the applicant, alerts Membership officers and the IIA notifications inbox, and logs the activity. Approving the invoice's payment marks the application paid.
  - **Confirmed (§3):** PDF uploads, invoice on application, an email to IIA for each application, photo, highest academic certificate, one supervisor reference, a "forgot member ID" option, at least one year of experience, and a 7-day turnaround (stated to applicants).
  - **Assumed:** required fields are title, full name, date of birth (18 or over), nationality, national ID or passport, mobile, address, employer, job title, years of experience, highest qualification with institution and year, the supervisor's name, position, organisation, email and phone, and a disciplinary declaration. Gender, alternative phone, sector, professional qualifications, other bodies, previous member number and IIA Global ID are optional.
  - **Assumed:** four declarations are required (Code of Ethics, information true, data use for membership, service messages); the newsletter is optional.
  - **Assumed:** only the Professional category is offered online. Other categories need their own rules and fees.
  - **Assumed:** PDFs up to 4 MB and photos (JPEG or PNG) up to 2 MB. Files are checked by content, stored privately in Firebase Storage and never served to browsers directly.
  - **Assumed:** anyone whose email is on the member register is told to contact the Membership office for reinstatement rather than applying again (§3: former members are reinstated).
  - **Confirmed:** the joining fee is UGX 500,000 (§3; the 50,000 in §2 is superseded). It is set through `IIA_APPLICATION_FEE_UGX` so a future change needs no code release. While it is unset, applicants can save drafts but not submit.
  - **Open:** HR submitting on behalf of staff, and whether the application should collect more for IIA Global.
- Slice 2 (PR #15): reviewing applications in a new staff **Applications** workspace. The Membership officer works through a checklist, opens the documents, and either returns the application to the applicant with a message (emailed; the applicant corrects and resubmits, keeping the same invoice) or recommends it. Management then approves it, sends it back with a reason, or declines it with a reason the applicant is emailed. Approval creates the member record with an IIA Uganda reference (`IIAU-YYYY-NNNNN`; the IIA membership number still comes from IIA Global), links it to the applicant's email so the member portal works straight away, and sends a welcome email. Every step is logged and kept in the application's history. The staff overview counts applications to review, awaiting approval and returned. A CSV for IIA Global lists newly approved members and marks them sent. This completes Phase 4.
  - **Assumed:** approval needs a second person (§1). The person who recommended cannot approve, send back or decline, even if they also hold the Management role.
  - **Assumed:** approval waits until the joining fee is paid (confirmed through the existing two-person payment approval).
  - **Assumed:** the 7-day turnaround runs from the latest complete submission, so time an applicant spends correcting a returned application does not count.
  - **Assumed:** declining cancels an unpaid joining-fee invoice. If the fee was already paid, Finance officers are emailed to arrange the refund and the applicant is told.
  - **Assumed:** the checklist covers identity, photo, academic certificate, experience, reference and the disciplinary declaration. Membership can ask for changes.
  - **Assumed:** new members get an internal IIA Uganda reference `IIAU-YYYY-NNNNN` per calendar year, never called a membership number (§3: IIA Global issues those). Their IIA Global ID is empty until Global registers them, and the CIA candidate ID an applicant gives is passed to Global rather than used as a member ID.
  - **Assumed:** a new member is `active` with no paid-through date until they pay the first annual subscription (UGX 450,000), which is billed separately from the joining fee (confirmed in Phase 5).
  - **Assumed:** the IIA Global file holds the IIA Uganda reference, title, name, email, phone, date of birth, gender, nationality, employer, job title, category, highest qualification, professional qualifications, any existing Global or CIA ID, and approval date. Adjust the columns once IIA Global's template is available.
  - **Not yet built:** a screen to record each new member's Global ID once IIA Global replies, and a reminder email when an application passes 7 days (today it is flagged in the queue).

### Phase 5 progress

Phase 5 is planned in four slices:
1. Subscriptions: the June–May membership year, members renewing and paying from the portal (with reactivation after a lapse of more than 2 years), and payment approval extending the paid-through date.
2. Renewal run: staff issue renewal invoices in bulk, reminders before and after 31 May, a grace period, and expiry.
3. Letters of good standing for paid-up members, with verification.
4. Statement reconciliation: import MTN, Airtel and bank exports and match them to invoices.

- Slice 1 (PR #16): the member portal shows the subscription the member can pay for now, with its lines and total. **Renew** issues an invoice and opens it; asking again reopens the same invoice with a fresh link. When Management approves the payment, the member's paid-through date moves to 31 May of that year, an expired member becomes active, and the income counts as "Membership subscriptions".
  - **Confirmed:** membership year June to May; annual subscription UGX 450,000; reactivation UGX 200,000 on top after a lapse of more than 2 years; no late penalties (§2, §3).
  - **Assumed:** renewing pays for the current membership year only; missed years are not billed.
  - **Assumed:** renewal for the coming year opens on 1 April.
  - **Assumed:** suspended and cancelled members cannot renew online; the Membership office reinstates them.
  - **Confirmed:** the joining fee does not include the first year. New members approved online pay the current year's subscription separately, from the portal.
  - **Assumed:** imported members without a paid-through date also pay the current year's subscription.
  - **Open:** pro-rating for mid-year joiners.
- Slice 2 (PR #17): a daily renewal run (Vercel Cron at 08:00 Kampala time, or **Run now** in Members > Renewals) sends renewal reminders and expires memberships whose grace has ended. Members in grace see "Renewal overdue" and the date grace ends; staff see how many have renewed, are still to renew and have expired.
  - **Confirmed:** a grace period of 3 months after the paid-through date (31 May → 31 August), with benefits kept during it; the membership is marked expired the day after.
  - **Assumed:** reminders on 1 April (renewal open), 15 May (due 31 May), 1 June (grace started) and 1 August (final). A member who renews is not reminded again; a missed run sends only the latest reminder.
  - **Assumed:** suspended and cancelled members are neither reminded nor expired, and members without a paid-through date are never expired automatically.
  - **Note:** on the first run, active imported members whose paid-through date plus 3 months has already passed are marked expired and emailed. Check the import before switching the schedule on.
- Slice 3 (PR #18): letters of good standing. A paid-up member gets one from the portal, optionally addressed to someone, and opens it as a printable page with a number (`GS-YYYY-NNNNN`), a verification code and a QR code. Anyone can check it at `/verify`, which says whether it is valid, expired or withdrawn and shows only what the letter itself states. The Membership office sees recent letters in Members and can withdraw one with a reason; the member is emailed.
  - **Confirmed:** the letter confirms the annual subscription is paid and the member is bound by the Code of Ethics (§2).
  - **Assumed:** only active members paid up to today qualify; members in grace, or without a recorded payment, do not.
  - **Assumed:** a letter is valid until the member's paid-through date, and holder details are fixed when it is issued. Suspending or cancelling the member withdraws their letters.
  - **Assumed:** asking again for the same addressee reopens the existing letter rather than numbering a new one.
  - **Assumed:** the signatory defaults to "Membership Office" and is set with `IIA_LETTER_SIGNATORY_NAME` and `IIA_LETTER_SIGNATORY_TITLE`. No signature image or stamp.
  - **Confirmed:** letters of good standing are free.
- Slice 4 (PR #19): statement reconciliation. A Finance officer uploads a CSV export of an MTN, Airtel or bank statement under Payments. Each incoming line is shown as already recorded, matching an invoice (the invoice number is quoted and the amount agrees), a possible match (one unpaid invoice of that amount whose name matches the payer), needing checking (wrong amount, invoice paid, cancelled or with a payment awaiting approval), or with no invoice found. The officer ticks lines, corrects or enters invoice numbers, and records them in one step. Each becomes an ordinary payment awaiting Management's approval. Payments recorded for that method within the statement's period that the statement does not show are listed for checking.
  - **Confirmed:** Finance can export MTN, Airtel and bank statements to Excel/CSV (§2).
  - **Assumed:** the export layouts. No sample has been seen, so columns are recognised by common header names (for example Transaction ID, Date, Amount or Credit, Debit, From Name, Narration). Dates are read day first, and summary lines above the header are skipped. **Needed:** one real export from each source, with personal details removed, to confirm.
  - **Assumed:** recording from a statement goes through the same checks and second-person approval as recording a payment by hand. Nothing is approved automatically.
  - **Not included:** Excel (.xlsx) files; save the export as CSV first.

### Phase 6 progress

Phase 6 is planned in four slices. Slice 1 is built. Slices 2 to 4 are **deferred: IIA Uganda will implement them in future**, once the details below are available.
1. Attendance certificates and CPD records.
2. **Deferred:** SMS through AfroSMS. **Needed:** the AfroSMS API documentation and a sender ID. Credentials are to be set in Vercel only, never shared in the repository or in chat.
3. **Deferred:** EMiCros ERP sync. **Needed:** how the ERP accepts or exports data (an API, or file import and export), and which records it needs (invoices, receipts, members).
4. **Deferred:** Payment gateway for cards and mobile money. **Needed:** the chosen provider (§2 lists it as a wish, to be discussed with third parties).

- Slice 1 (this change): certificates of attendance and CPD.
  - Every morning (Vercel Cron, 08:30 Kampala) certificates are issued for events that ended within the last 400 days. The events team can also issue them from the event report.
  - A certificate goes to each participant who attended and whose ticket is paid or free. It uses the name they gave for the certificate and carries the event's CPD hours, a number (`CERT-YYYY-NNNNNN`), a verification code and a QR code. It is emailed with a private link.
  - Late payers get theirs the morning after Finance's approval, and nobody gets two.
  - `/verify` now checks both letters and certificates.
  - The member portal shows CPD hours by calendar year, including hours from imported past attendance, and the certificates to reopen. A participant who attended but has not paid is told the certificate follows payment.
  - **Confirmed:** certificates are issued automatically after the event, only to fully paid participants, with CPD hours added after payment (§5).
  - **Assumed:** free tickets count as fully paid. In-person attendance means checked in at a desk.
  - **Confirmed:** online participants, who cannot be checked in at a desk, receive a certificate once paid without proof of attendance.
  - **Assumed:** CPD totals run by calendar year. The certificate signatory is the same as for letters (`IIA_LETTER_SIGNATORY_NAME` / `_TITLE`).
  - **Not included:** withdrawing or reissuing a certificate (for example after a name correction), and per-session attendance for multi-day events.

## Future work

Deferred by IIA Uganda, to be implemented later:

| Item | From | Needed before starting |
| --- | --- | --- |
| SMS notifications through AfroSMS | Phase 6, slice 2 | AfroSMS API documentation, sender ID; credentials set in Vercel only |
| EMiCros ERP sync | Phase 6, slice 3 | How the ERP imports and exports data, and which records it needs |
| Card and mobile money payment gateway | Phase 6, slice 4 | The chosen provider and its test account |
