# Handover — booking emails + staff alert for pending transfers

## Questions (ask once; the plan assumes the recommendation)

- **Q1 Who gets the guest emails?** Recommend: the signed-in account's email, verified or not. Text is fixed (no guest-typed values), max 5 booking mails per address per hour. Alternatives: verified accounts only (safest, but a guest who signs up at checkout gets nothing); the contact email typed at checkout (lets one account mail any address).
- **Q2 Retry a failed email?** Recommend: no. One attempt after the booking is saved; a failure is logged only. PR-13 stays partial. Alternative: mail outbox with retries and status on the reservation page (migration + worker or cron; there is no scheduler, PR-05).
- **Q3 Staff alert.** Recommend: count badge on "Front desk" + the list refreshes itself (30 s), AND an email to the hotel payment inbox when mail is on (the badge only helps while the app is open). Alternative: badge only.

## Deps (approval required)

None.

## Header

- **Scope:** user request + PR-13 (partial: confirmation, awaiting payment, confirmed, rejected). Supersedes the earlier "no system emails" choice for transfers.
- **PR-13 "Done when" (verbatim):** "A direct booking triggers an email within a minute · a failed send retries and surfaces on the reservation page." First line covered. Second line deferred (Q2). Not covered: modification, cancellation, pre-arrival, receipt.
- **Migrations planned:** none.
- **Routes new:** `/api/front-desk/pending-payments`. **Pages / nav:** no new page or nav item; badge on the existing Front desk link.
- **Audit labels:** none (no new command). **PII_KEYS:** none (no new input). **Permissions:** no new key (`frontDesk.view`).
- **Skills used:** writing-and-executing-plans, brainstorming.
- **Security-sensitive:** P2 (outbound mail, abuse, PII in logs), P1 (cqrs adapter), P4 (tenant scoping).
- **Do not touch:** `booking-engine/ui/.AuthPanels.svelte.swp`, `booking-engine/ui/AuthPanels.svelte`.

## Design (binding)

- Mail is sent only by route adapters, after the executor has returned (transaction committed). Never awaited. Handlers and `server/domain` never import the mail module.
- Send failure: caught, logged by code or name only (SMTP errors contain addresses). Booking, payment and HTTP response are unaffected.
- Replayed results (`replayed` set: hold replay, idempotency-key replay) send nothing.
- Mail off (`guestMail()` null): nothing is sent; the badge still works.
- Only online bookings (`booking.guestAccountId` set) get mail. Recipient comes from `guest_account.email`, never from the request or `guest.email`.
- Subject and body contain only server or staff data: hotel name, booking code, dates, room type names, money, payment email, bank details, links built from `mail.appUrl`. Never: guest names, contact email, phone, notes, billing fields, transaction code.
- Plain text only (existing `Mailer`). QR is not attached; the mail links to the booking lookup page, which shows it.

## Packages

```
P1: {
  kind: domain-kernel                 # cqrs adapter
  files: [src/lib/server/cqrs/endpoint.ts, src/lib/server/cqrs/endpoint.test.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    export type AfterCommit<R> = (result: R) => Promise<void> | void
    export function runAfterCommit<R>(name: string, result: R, after?: AfterCommit<R>): void
      # no `after`, or result.replayed truthy → nothing; else Promise.resolve().then(() => after(result)).catch(log)
      # returns synchronously; log: console.error(`[after-commit] ${name} failed`, code ?? Error.name ?? 'unknown')  — never message/stack
    staffCommand(contract, handler, opts?: { maxBodyBytes?: number; after?: AfterCommit<ResultOf<C>> })
    publicCommand(contract, handler, opts: PublicOptions & { after?: AfterCommit<ResultOf<C>> })
  data: callers — publicCommand: api/public/bookings, api/public/holds; staffCommand with opts: api/setup/payment-qr, api/setup/photos. None need changes.
  errors: execute throws → `after` not called
  acceptance: typecheck; endpoint tests pass; response status and body unchanged
  tests: runAfterCommit — replayed skips; sync throw and rejected promise do not escape; never-resolving `after` does not block; log holds no error message
}

P2: {
  kind: handler                       # server mail module (no contract)
  files: [src/lib/server/notifications/booking-mail.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export async function sendBookingReceived(db: DB, confirmationCode: string, mail: GuestMail): Promise<void>   # booking.confirmationCode
    export async function sendTransferOutcome(db: DB, reservationId: string, outcome: 'CONFIRMED' | 'REJECTED', mail: GuestMail): Promise<void>
    # GuestMail from '../mail'. Module imports no $env, no $lib/server/db singleton, nothing from features/.
  content:
    lookup: booking ⋈ property ⋈ guest_account (guest_account.property_id = booking.property_id); rooms = reservations of booking ⋈ room_type.
      No row (unknown code, no guest account, reservation without booking) → return.
    common: booking code · "Stay: <formatDate(min checkIn)> to <formatDate(max checkOut)>" · one line per room "<room type>: <money>" · "Total: <money>" (quotedTotalCents, formatMoney with property currency)
    lookupUrl = `${mail.appUrl}/book/${slug}/confirmation?code=${code}`
    received, transferChannel null:  subject `Booking confirmed ${code} - ${hotel}` · "You pay at the hotel." · lookupUrl
    received, transferChannel set:   subject `Booking received, awaiting payment ${code} - ${hotel}`
      "Your booking is NOT confirmed yet." · "Amount to transfer: <depositDueCents> (first night of each room). The rest is paid at the hotel."
      "Pay by: <TRANSFER_CHANNEL_LABEL>" · BANK only: property.bankTransferDetails.trim() when non-blank
      "After a successful transfer, email your payment details, including the transaction code (reference number), to <paymentEmail>."
        paymentEmail '' → "After a successful transfer, contact the front desk with your transaction code."
      "Payment instructions and QR code: <lookupUrl>" · "If you did not make this booking, ignore this email."
    outcome CONFIRMED: subject `Booking confirmed ${code} - ${hotel}` · "We received your payment. Your booking is confirmed." · rooms not CANCELLED · lookupUrl
    outcome REJECTED:  subject `Booking not confirmed ${code} - ${hotel}` · "We could not confirm your transfer, so the rooms were released."
      "If you already paid, email your transaction code to <paymentEmail>." ('' → "contact the front desk")
    staff alert (inside sendBookingReceived, transfer only, paymentEmail non-blank):
      to paymentEmail · subject `Transfer booking awaiting payment ${code}`
      booking code · channel · amount due · arrival date · room count · `${mail.appUrl}/reservations/${oldest reservation id}` · no guest data
  data: read only; all queries finish before the first send; no transaction opened
  security: caps via rateLimit — `booking-mail:${email}` 5/hour (ALL guest booking mails: received, confirmed, rejected; one shared bucket), `booking-alert:${propertyId}` 30/hour (staff alert);
            over the cap → that mail is skipped silently. The staff alert is not counted in the guest bucket. No logging of address, body or links.
  errors: a send rejection propagates (caller logs); guest and staff sends are independent (Promise.allSettled, then rethrow the first failure)
  acceptance: typecheck
  tests: P6
}

P3: {
  kind: route-adapter
  files: [src/routes/api/public/bookings/+server.ts, src/routes/api/reservations/confirm-transfer/+server.ts, src/routes/api/reservations/reject-transfer/+server.ts]
  depends_on: [P1, P2]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    bookings: publicCommand(CreateBooking, createBooking, { rate (unchanged), after: ({ confirmationCode }) => { const mail = guestMail(); if (mail) return sendBookingReceived(getDb(), confirmationCode, mail); } })
    confirm:  staffCommand(ConfirmTransfer, confirmTransfer, { after: ({ reservationId }) => … sendTransferOutcome(getDb(), reservationId, 'CONFIRMED', mail) })
    reject:   staffCommand(RejectTransfer, rejectTransfer, { after: … 'REJECTED' })
    imports: guestMail from '$lib/server/config', getDb from '$lib/server/db'
  acceptance: typecheck; with Mailpit each of the three actions delivers within a minute; with SMTP unreachable all three still succeed
  tests: manual (Mailpit)
}

P4: {
  kind: contract + handler + route-adapter
  files: [
    src/lib/features/front-desk/get-pending-payments/contract.ts,
    src/lib/features/front-desk/get-pending-payments/handler.server.ts,
    src/routes/api/front-desk/pending-payments/+server.ts
  ]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    GetPendingPayments = query<{ count: number; latestBookedAt: string | null }>()({ name: 'frontDesk.pendingPayments', path: '/api/front-desk/pending-payments', permission: 'frontDesk.view', input: z.object({}) })
    export const getPendingPayments: QueryHandler<typeof GetPendingPayments>
    export const GET = staffQuery(GetPendingPayments, getPendingPayments)
  data: reservation ⋈ booking, status 'PENDING'; count = distinct booking ids (same unit as get-daily-ops awaitingPayment rows); latest = max(booking.createdAt) as ISO
  security: reservation.propertyId AND booking.propertyId = actor.propertyId; no guest data returned
  acceptance: typecheck; 2-room pending booking counts 1 (access test count fails until P7)
  tests: P7
}

P5: {
  kind: slice-ui
  files: [src/lib/features/front-desk/get-pending-payments/PendingPaymentsBadge.svelte, src/routes/(app)/+layout.svelte]
  depends_on: [P4]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    component, no props: ask(GetPendingPayments, {}) in afterNavigate (also runs on mount) and setInterval 30_000 (cleared on destroy)
      failed ask → keep the last value, show nothing new
      count > 0 → badge ("9+" above 9), title and sr-only text "<n> bookings awaiting payment"
      count or latestBookedAt differs from the previous successful answer → invalidate('app:ops')  (not on the first answer)
      skip invalidate while navigating.to is non-null ($app/state) and do NOT update the stored count/latestBookedAt on that tick, so the next poll retries
    layout: the item with href '/' gets `relative` and renders <PendingPaymentsBadge />; badge is absolutely positioned (top-right), adds no width
  acceptance: typecheck; all nav items for an ADMIN fit at 1263 px with the badge showing; badge not clipped; a new transfer booking appears on an open Front desk page within 30 s without reload
  tests: manual
}

P6: {
  kind: test
  files: [src/lib/server/booking-notifications.integration.test.ts]
  depends_on: [P2]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:   # real executors + makeProperty; capturing Mailer as in guest-account.integration.test.ts; APP_URL with a base path
    1 pay at hotel → one mail to the account email, `Booking confirmed <code>`, lookup link; no staff mail
    2 transfer → guest mail says NOT confirmed, amount "$110.00", payment email, bank details; staff mail to payment email with /reservations/<id>
    3 marker strings in first/last name, contact email, phone, notes, billing fields → in no subject or body; no mail addressed to the contact email
    4 confirm then sendTransferOutcome CONFIRMED / reject then REJECTED → right subject to the account email; transaction code absent
    5 sixth guest booking mail to one address within the hour is skipped, whether received or outcome; staff alert still sent
    6 unknown code / reservation without an online booking → nothing sent
    7 throwing Mailer → the call rejects, booking and reservations unchanged, staff send still attempted
  acceptance: file passes
}

P8: {
  kind: test
  files: [src/lib/server/booking-mail-routes.integration.test.ts]
  depends_on: [P1, P2, P3]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:   # call the exported POST of each route with a fake RequestEvent against the test DB; vi.mock('$lib/server/config') for a capturing guestMail
    1 api/public/bookings → one guest mail after the 201; replay with the same holdId → no new mail
    2 api/reservations/confirm-transfer → one mail; repeated Idempotency-Key → no new mail
    3 api/reservations/reject-transfer → one mail; a failing mailer leaves the response ok
  acceptance: file passes
}

P7: {
  kind: test
  files: [src/lib/server/access.integration.test.ts, src/lib/server/transfer-booking.integration.test.ts]
  depends_on: [P4]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:
    access: pin 'frontDesk.pendingPayments': 'frontDesk.view'; contract count 73 → 74 (title and all three count assertions, including Object.keys(EXPECTED).toHaveLength)
    transfer: count 0 → 1 for a 2-room booking (latestBookedAt set) → 0 after confirm; 0 after reject; other property sees 0; POS → FORBIDDEN
  acceptance: both files pass
}
```

## Waves

| Wave | Packages | Orchestrator steps |
| --- | --- | --- |
| 1 | P1, P2, P4 | none |
| 2 | P3, P5, P6, P7 | |
| 3 | P8 | after: typecheck, full suite, docker |

**Hot-files:** `server/cqrs/endpoint.ts` → P1 (W1) · `(app)/+layout.svelte` → P5 (W2). Untouched: `schema.ts`, `enums.ts`, `server/domain/*`, `audit/*`, `audit-labels.ts`, `testkit.ts`, `seed.ts`, `package.json`, `docker-compose.yml`.

## Backward compatibility

- `staffCommand` / `publicCommand` options only widen; existing callers unchanged.
- No contract name, input, result, schema or enum change. One new query (access test pin, P7).
- `server/mail.ts` and `config.ts` unchanged; account mails unaffected.

## Assumptions

- Front-desk-created and OTA reservations get no email.
- Rejection mail carries no reason (there is no reason field).
- Mail lost on a process restart or SMTP failure is not resent; staff still see the pending booking in the app.
- Send status is not stored or shown; no on-screen "we emailed you" text.
- Rate caps are in memory (per process), like the existing limiter.
- Badge counts all pending bookings of the property, not only unseen ones.

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'
COMPOSE_PROFILES=mail SMTP_URL=smtp://mailpit:1025 MAIL_FROM=no-reply@pms.test APP_URL=http://localhost:8088 docker compose up -d --build
```

Manual (`http://localhost:8088`, Mailpit `http://127.0.0.1:8025`):
- Pay-at-hotel booking → one mail. Transfer booking → guest mail + inbox alert; badge and Front desk list update without reload. Confirm one, reject one → guest mail each; badge drops.
- `docker compose stop mailpit` → book and confirm still succeed; log shows `[after-commit] … failed` with no address.
- Screenshot as ADMIN at 1263 px with the badge showing; check 360 px.

Close-out (orchestrator): PR-13 → 🟡 Partial with note; README + `.env.example` / compose mail comment (now also booking mail); `pending-deploys.md` (booking emails need `SMTP_URL`, `MAIL_FROM`, `APP_URL`; payment email doubles as the alert inbox).
