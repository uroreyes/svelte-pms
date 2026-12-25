# Handover — Multi-page booking flow

## Header

- **Scope:** `docs/superpowers/specs/2026-12-24-booking-wizard-design.md` (approved). Not a PR-xx item.
- **Migrations planned:** `0008_booking_billing` (no hand-written SQL). **Deps:** none. **New contracts:** none (access test count stays 60).
- **New pages** under `/book/[property]`: `rooms`, `review`, `billing`, `payment`, `done`. `/book/[property]` becomes the dates step. `confirmation` (lookup) unchanged. Staff nav unchanged.
- **Audit labels:** none. **PII_KEYS:** add `billingName`, `billingCompany`, `billingTaxId`, `companyName`, `bankTransferDetails` (`billingAddress` already listed).
- **Skills used:** writing-and-executing-plans (writing mode).
- **Security-sensitive:** P3 (public command: PII, payment choice; public query returns bank details), P4 (bank details edit), P6 (PII display), P2/P9/P10 (PII in sessionStorage).
- **Working tree:** holds uncommitted sub-path and calendar work. Build on it. Never `checkout`, `stash`, `restore` or revert.
- **URLs:** `appPath()` for every href / goto / redirect; `stepPath()` returns base-less paths; contract `path` stays base-less; `ask()` / `send()` already prefix (PROJECT_CONTEXT §4.9).

## Packages

```
P1: {
  kind: migration
  files: [src/lib/shared/domain/enums.ts, src/lib/server/db/schema.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export const BOOKING_PAYMENT_CHOICES = ['PAY_AT_HOTEL', 'BANK_TRANSFER'] as const;
    export type BookingPaymentChoice = (typeof BOOKING_PAYMENT_CHOICES)[number];
    export const BOOKING_PAYMENT_LABEL: Record<BookingPaymentChoice, string>   # 'Pay at hotel' · 'Bank transfer'
    schema:
      pgEnum bookingPaymentChoice = pgEnum('booking_payment_choice', BOOKING_PAYMENT_CHOICES)
      booking: paymentChoice 'payment_choice' notNull default 'PAY_AT_HOTEL';
               billingName 'billing_name', billingCompany 'billing_company', billingAddress 'billing_address', billingTaxId 'billing_tax_id' — text, nullable
               comment on the billing columns: personal data, in scope of PR-22 erasure
      property: bankTransferDetails 'bank_transfer_details' text notNull default ''
  data: booking, property. Existing rows take the defaults; no data migration.
  acceptance: typecheck 0 errors
  tests: P11
}

P2: {
  kind: domain-kernel            # module-level shared code, pure + sessionStorage
  files: [src/lib/features/booking-engine/wizard.ts, src/lib/features/booking-engine/wizard.test.ts, src/lib/features/booking-engine/ui/StaySummary.svelte]
  depends_on: [P1]
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures (wizard.ts; no $app/* and no paths.ts import; contract imports are `import type` only):
    export type Step = 'dates' | 'rooms' | 'review' | 'billing' | 'payment';
    export interface CartEntry { roomTypeId: string; ratePlanId: string | null }
    export interface Draft {
      checkIn: string | null; checkOut: string | null; adults: number; children: number; rooms: CartEntry[];
      guest: { firstName: string; lastName: string; email: string; phone: string };
      notes: string;
      billing: { name: string; company: string; address: string; taxId: string };
      paymentChoice: BookingPaymentChoice;
      notice: string;            # one-shot message shown on the rooms page
    }
    export interface DoneRecord {
      booking: CreatedBooking; checkIn: string; checkOut: string; nights: number; currency: string;
      rooms: { name: string; planName: string }[]; guestName: string;
      paymentChoice: BookingPaymentChoice; bankTransferDetails: string | null;
    }
    export function emptyDraft(): Draft                       # adults 2, children 0, PAY_AT_HOTEL, everything else empty
    export function parseDraft(raw: string | null): Draft     # bad JSON / wrong shape → emptyDraft fields; unknown paymentChoice → PAY_AT_HOTEL
    export function loadDraft(slug: string): Draft            # key `pms.booking.${slug}`
    export function saveDraft(slug: string, draft: Draft): void
    export function clearDraft(slug: string): void
    export function loadDone(slug: string): DoneRecord | null  # key `pms.booking.${slug}.done`
    export function saveDone(slug: string, record: DoneRecord): void
    export function missingStep(draft: Draft, step: Step): Step | null
    export function stepPath(slug: string, step: Step | 'done'): string   # dates → `/book/${slug}`, else `/book/${slug}/${step}`
    export function resolveCart(rooms: CartEntry[], offers: AvailabilityOffer[]): { kept: AvailabilityOffer[]; dropped: number }
    export function cartTotal(offers: AvailabilityOffer[]): number
    export function isSoldOut(error: ApiError): boolean       # code 'CONFLICT' && typeof details.reason === 'string'
  rules:
    - storage: sessionStorage inside try/catch, module-level Map as fallback when it throws
    - missingStep, in order: rooms+ need checkIn && checkOut && checkOut > checkIn → 'dates';
      review+ need rooms.length >= 1 → 'rooms';
      payment needs trimmed guest.firstName, lastName, email, billing.name, billing.address → 'billing'; else null
    - resolveCart: keep an entry only if an offer matches (roomTypeId, ratePlanId), offer.bookable,
      kept count of that room type < offer.maxRooms, and kept.length < 5; keeps entry order
    - StaySummary.svelte props: { offers: AvailabilityOffer[]; checkIn: string; checkOut: string; party: { adults: number; children: number }; currency: string; onremove?: (index: number) => void }
      title "Your stay", dates, party "per room", one line per room (name, plan, total), Remove button (type="button") only when onremove, grand total; empty: "Add up to 5 rooms."
      reuse markup of the current aside in src/routes/book/[property]/+page.svelte; formatDate, formatMoney, cartTotal
  security: draft holds guest PII; sessionStorage only (never localStorage, cookies or URL)
  acceptance: wizard.test.ts passes; typecheck 0 errors
  tests (wizard.test.ts): parseDraft bad JSON / partial object / unknown choice; missingStep for each step and each missing field;
    resolveCart drops unmatched, unbookable, over-maxRooms (across two plans of one type) and 6th room; isSoldOut true for {reason}, false for {totalCents} and non-CONFLICT
}

P3: {
  kind: contract + handler
  files: [
    src/lib/features/booking-engine/create-booking/contract.ts,
    src/lib/features/booking-engine/create-booking/handler.server.ts,
    src/lib/features/booking-engine/search-availability/contract.ts,
    src/lib/features/booking-engine/search-availability/handler.server.ts,
    src/lib/server/audit/record.ts
  ]
  depends_on: [P1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    CreateBooking.input adds (flat, not nested — redaction is by key name):
      paymentChoice: z.enum(BOOKING_PAYMENT_CHOICES).default('PAY_AT_HOTEL'),
      billingName: optionalText(120), billingCompany: optionalText(160), billingAddress: optionalText(400), billingTaxId: optionalText(40)
    CreatedBooking result unchanged (no billing or bank data: results are audited)
    AvailabilityView.property adds: bankTransferDetails: string | null      # trimmed; '' → null
    PII_KEYS adds: 'billingName', 'billingCompany', 'billingTaxId', 'companyName', 'bankTransferDetails'
  rules:
    - createBooking: before any insert, paymentChoice === 'BANK_TRANSFER' && !p.bankTransferDetails.trim() → invalid
    - booking insert stores paymentChoice and the four billing fields (?? null)
    - no other change to pricing, locking order or expectedTotalCents check
  data: property (read), booking (insert). Locks unchanged. No money recorded: no folio_payment.
  security: public command; payment choice validated server-side against the enum and the property's configuration; rate limits unchanged.
    Bank details become publicly readable through GET /api/public/availability (inherent in showing them on the public payment page).
  errors: invalid('Bank transfer is not available for this property')
  acceptance:
    - existing callers that send no new field still book (PAY_AT_HOTEL)
    - BANK_TRANSFER with no configured details is rejected and nothing is written
    - audit_event.input holds no billing value
  tests: P11
}

P4: {
  kind: contract + handler + slice-ui
  files: [
    src/lib/features/setup/update-property-settings/contract.ts,
    src/lib/features/setup/get-setup/contract.ts,
    src/lib/features/setup/get-setup/handler.server.ts,
    src/routes/(app)/setup/+page.svelte
  ]
  depends_on: [P1]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    UpdatePropertySettings.input adds: bankTransferDetails: z.string().trim().max(500).optional()   # omitted = keep, '' = clear (handler's .set(input) already does this)
    SetupView.property adds: bankTransferDetails: string
    page: textarea id p-bt, label "Bank transfer details", maxlength 500, sm:col-span-2,
      hint "Shown to anyone using the public booking page. Leave empty to hide bank transfer."
  security: roles via existing 'setup.manage' (Manager and Super admin by default); scoped by actor.propertyId
  acceptance: saving shows "Saved" and the value survives reload; typecheck 0 errors
  tests: P11
}

P5: {
  kind: contract + handler + slice-ui
  files: [
    src/lib/features/booking-engine/get-calendar/contract.ts,
    src/lib/features/booking-engine/get-calendar/handler.server.ts,
    src/lib/features/booking-engine/get-calendar/BookingCalendar.svelte
  ]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    GetBookingCalendar.input adds: roomTypeId: id.optional()
    BookingCalendar props add: roomTypeId?: string   # passed to ask()
    let month = $state<string | null>(checkIn?.slice(0, 7) ?? null);   # opens on the chosen month
  rules: handler filters room types by (propertyId, roomTypeId); roomTypeId given and no row → notFound('Room type')
  security: the filter stays scoped by the slug's property id; no counts exposed
  acceptance: without roomTypeId the response is unchanged (booking-calendar.integration.test.ts passes unmodified)
  tests: P11
}

P6: {
  kind: contract + handler + slice-ui
  files: [
    src/lib/features/reservations/get-reservation/contract.ts,
    src/lib/features/reservations/get-reservation/handler.server.ts,
    src/routes/(app)/reservations/[id]/+page.svelte
  ]
  depends_on: [P1]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    ReservationDetailView.reservation adds:
      webBooking: { code: string; paymentChoice: BookingPaymentChoice; billingName: string | null; billingCompany: string | null; billingAddress: string | null; billingTaxId: string | null } | null
  rules:
    - filled whenever r.bookingId is set (single-room too); reuse the booking row already selected for `booking`
    - `booking` (group list) behaviour unchanged
    - card "Online booking" in the main column, only when webBooking: booking code (the guest's transfer reference), BOOKING_PAYMENT_LABEL, billing lines that are non-null;
      for BANK_TRANSFER add "Post the payment to the folio when received."
  security: 'reservations.view'; reservation already scoped by actor.propertyId
  acceptance: reservation created at the front desk shows no card; typecheck 0 errors
  tests: P11
}

P7: {
  kind: domain-kernel
  files: [src/lib/server/domain/folio.ts, src/lib/features/front-desk/check-in/handler.server.ts]
  depends_on: [P1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    openFolio input adds optional: companyName?: string | null; taxId?: string | null; billingAddress?: string | null
  rules:
    - check-in, when res.bookingId: select booking by (id, propertyId = actor.propertyId); folio payerName = billingName ?? "First Last",
      companyName = billingCompany, taxId = billingTaxId, billingAddress = billingAddress
    - no bookingId or empty billing → folio exactly as today
  data: booking (read, no lock), folio (insert). Lock order unchanged.
  callers: openFolio — check-in (passes new fields), open-split-folio (unchanged, no prefill: different payer)
  acceptance: every room of a multi-room booking gets the same prefill at its check-in; still editable with folio.updateBilling
  tests: P11
}

P8: {
  kind: page-load + slice-ui
  files: [
    src/routes/book/[property]/+layout.ts,
    src/routes/book/[property]/+page.svelte,
    src/routes/book/[property]/rooms/+page.ts,
    src/routes/book/[property]/rooms/+page.svelte
  ]
  depends_on: [P2, P3, P5, P9, P10]     # after P9/P10: they copy markup out of the old +page.svelte that this package rewrites
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    +layout.ts: export const ssr = false;      # makes sessionStorage usable in load and component init
    guard (rooms/+page.ts):
      const missing = missingStep(loadDraft(params.property), 'rooms');
      if (missing) redirect(307, appPath(stepPath(params.property, missing)));
      return { slug: params.property };
    every page: let draft = $state(loadDraft(data.slug)); $effect(() => saveDraft(data.slug, draft));
      and call saveDraft explicitly before each goto (the guard reads storage)
  dates page (existing +page.ts stays):
    - two <input type="date"> (check-in, check-out), adults, children ("per room"); no BookingCalendar
    - min: check-in = `today` from ask(GetBookingCalendar, { property }) on mount (no new Date()); check-out = addDays(checkIn, 1)
    - submit: ask(SearchAvailability, …) → error: <ErrorNote>, stay; ok: goto rooms
    - remove cart, guest form and confirmation block from this file (moved to other steps)
  rooms page:
    - on mount: ask(SearchAvailability); resolveCart(draft.rooms); replace draft.rooms with kept; show notice
      (dropped > 0 → "N room(s) are no longer available for these dates and were removed.", else draft.notice); clear draft.notice
    - search error → <ErrorNote> + link "Change dates"
    - one card per room type with its plan offers (move the existing card markup, price details, tax notes, unavailable messages)
    - each card: button "Availability" (type="button", aria-expanded), also on unbookable types; "Add room" adds a CartEntry and opens that card;
      one card open at a time
    - open card: <BookingCalendar slug roomTypeId bind:checkIn={pickIn} bind:checkOut={pickOut} />, initialised from the draft dates
    - button "Change stay to <in> → <out>" when both picked and differ from the draft: set draft dates (whole booking), re-search, resolveCart, notice
    - aside: StaySummary with onremove; "Review booking" disabled while cart empty or searching → review
  acceptance:
    - first page has date pickers and guest count only
    - picking a room opens that room type's calendar; changing dates there re-checks every chosen room
    - max 5 rooms; "Add room" respects offer.maxRooms
    - refresh and back keep dates, party and rooms; /rooms with empty storage redirects to the dates page
    - no root-absolute URL (paths.guard.test.ts passes); no horizontal scroll at 390 px
  tests: logic in P2; click-through in Verification
}

P9: {
  kind: page-load + slice-ui
  files: [
    src/routes/book/[property]/review/+page.ts,
    src/routes/book/[property]/review/+page.svelte,
    src/routes/book/[property]/billing/+page.ts,
    src/routes/book/[property]/billing/+page.svelte
  ]
  depends_on: [P2, P3]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures: guard as in P8 with step 'review' / 'billing'; draft handling as in P8
  review page (no inputs):
    - ask(SearchAvailability) + resolveCart; dropped > 0 → draft.notice, goto rooms (replaceState)
    - dates, nights, party, each room: type, plan, breakfast / refund terms, per-night prices; taxes; total
    - "Proceed to checkout" → billing; link back to rooms
  billing page (no availability call):
    - guest: first name*, last name*, email*, phone; special requests (maxlength 500)
    - billing: name* (maxlength 120), company (optional, 160), address* (textarea, 400), tax ID (optional, 40)
    - keep autocomplete attributes and maxlengths of the current guest form
    - submit "Continue to payment" → payment
  security: PII stays in the draft; nothing in URL
  acceptance: review is read-only; billing values survive refresh and back; missing data redirects to the first missing step
  tests: P2
}

P10: {
  kind: page-load + slice-ui
  files: [
    src/routes/book/[property]/payment/+page.ts,
    src/routes/book/[property]/payment/+page.svelte,
    src/routes/book/[property]/done/+page.ts,
    src/routes/book/[property]/done/+page.svelte
  ]
  depends_on: [P2, P3]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    payment guard: step 'payment'
    done guard: !loadDone(params.property) → redirect(307, appPath(stepPath(params.property, 'dates')))
    send(CreateBooking, { property, checkIn, checkOut,
      rooms: kept.map(o => ({ roomTypeId: o.roomTypeId, ratePlanId: o.ratePlanId, adults, children })),
      guest, notes: notes || undefined, billingName, billingCompany, billingAddress, billingTaxId (blank → undefined),
      paymentChoice, expectedTotalCents: cartTotal(kept) })
  payment page:
    - ask(SearchAvailability) + resolveCart; dropped > 0 → draft.notice, goto rooms (replaceState)
    - StaySummary; <fieldset> with <legend>"Payment": radio "Pay at hotel"; radio "Bank transfer" only when view.property.bankTransferDetails
      (stored BANK_TRANSFER without details → PAY_AT_HOTEL)
    - bank transfer selected: details (whitespace-pre-line) + "Use your booking code as the payment reference. It is shown after you confirm."
    - "Confirm booking" disabled while pending; stays disabled after success
    - success: saveDone, clearDraft, goto done (replaceState). Do not mutate draft after clearDraft (the $effect would restore it)
    - failure: isSoldOut → draft.notice = error.message, save, goto rooms; other CONFLICT → <ErrorNote> and re-search so the new total shows;
      anything else → <ErrorNote>
  done page: move the current confirmation block (code, dates, rooms, total, lookup link); add payment choice;
    BANK_TRANSFER → bank details + "Reference: <booking code>"
  errors: ErrorNote for ApiResult failures
  acceptance:
    - stale total is rejected and the new total shown before a second confirm
    - sold-out at confirm lands on rooms with the message
    - after success, Back cannot resubmit (empty draft redirects); refreshing done keeps the confirmation
    - bank transfer hidden when no details are configured
  tests: P2 (isSoldOut), P11 (server)
}

P11: {
  kind: test
  files: [src/lib/server/booking-wizard.integration.test.ts]
  depends_on: [P3, P4, P5, P6, P7]     # needs migration 0008 applied to the test DB
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:
    - booking stores paymentChoice + four billing fields; omitting them → PAY_AT_HOTEL, nulls
    - BANK_TRANSFER without details → VALIDATION; no booking, guest or reservation row, sold_count unchanged
    - BANK_TRANSFER with details → stored; no folio / folio_payment row; unknown paymentChoice → VALIDATION
    - another property's bank details do not enable or appear for this slug
    - audit rows of bookingEngine.book, setup.updatePropertySettings, folio.updateBilling contain none of the billing / company / bank values
    - updatePropertySettings without bankTransferDetails keeps it; '' clears it; FRONT_DESK → FORBIDDEN
    - availability: bankTransferDetails null when empty, string when set
    - reservations.detail: webBooking for single and multi-room online booking; null for front-desk reservation
    - check-in (makeCheckIn(() => TEST_PII_KEYRING)) prefills payerName, companyName, taxId, billingAddress on both rooms of a 2-room booking; guest name when no billing
    - calendar with roomTypeId: price and open state of that type only (booked out → closed while the other type stays open); another property's roomTypeId → NOT_FOUND
  acceptance: file passes; pms, pricing, audit, booking-calendar, daily-ops, access, reset-operational-data tests pass unmodified
}
```

## Waves

| Wave | Packages | Notes |
| --- | --- | --- |
| 1 | P1, P5 | then orchestrator: `drizzle-kit generate --name=booking_billing`, migrate test DB |
| 2 | P2, P3, P4, P6, P7 | disjoint |
| 3 | P9, P10, P11 | disjoint |
| 4 | P8 | rewrites the old booking page |

**Hot-files:** `schema.ts`, `enums.ts` → P1 (wave 1) · `audit/record.ts` → P3 · `server/domain/folio.ts` → P7 (wave 2). Untouched: `cqrs/*`, `audit-labels.ts`, `(app)/+layout.svelte`, `testkit.ts`, `seed.ts`, `package.json`, `docker-compose.yml`.

## Backward compatibility

- `CreateBooking`: new input fields are optional or defaulted. Callers (`book/[property]/+page.svelte`, audit / booking-calendar / pms / pricing / reset-operational-data tests) need no change.
- `SearchAvailability`: additive result field. `NewReservationForm.svelte` unaffected.
- `GetBookingCalendar`: optional input. `UpdatePropertySettings`: optional input. `GetSetup`, `GetReservation`: additive.
- `openFolio`: optional fields only.
- New columns have defaults or are nullable: seed, bootstrap, testkit, reset tool unaffected. No route or command renamed.

## PII and retention

- New PII: `booking.billing_*` (copied to `folio.payer_name` / `company_name` / `tax_id` / `billing_address` at check-in). Not encrypted, same class as guest contact data.
- Redaction: PII_KEYS (P3). Bank details are redacted too, so the audit log shows who changed settings and when, not the old or new account.
- Retention: no job now (PR-22 open, needs PR-05). PR-22 scope must include these columns. Go-live reset already deletes `booking` and `folio` rows.
- Browser: draft cleared on confirm; an abandoned draft and the done record (guest name) last until the tab closes.

## Questions

None blocking.

## Assumptions (tell the user at the checkpoint)

- Billing name and address required, company and tax ID optional. Required by the billing page only; the server accepts a booking without them.
- One party (adults / children) applies to every room, as today.
- Bank details and reference are shown on the done page only, not in "Find my booking". A guest who closes the tab has no copy (no emails).
- Folios exist only from check-in, so a transfer received before arrival cannot be posted until check-in.
- Calendar "open" means at least one unit; a cart with two rooms of a type is re-checked after the date change.

## Deps

None.

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
node22 'npx drizzle-kit generate --name=booking_billing'      # after wave 1
node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'
docker compose up -d --build
```

Manual, `http://localhost:8088/book/harbor-house`:
- dates → rooms (open a calendar, change dates) → review → billing → payment (both choices; set bank details in Setup first) → done.
- Refresh and Back on each step; open `/book/harbor-house/payment` in a new tab → dates page.
- Staff: reservation shows "Online booking"; check in → folio billing prefilled.
- Screenshots of rooms and payment at 1263 px and 390 px.

Close-out: `rm -rf build` if a sub-path build was made; add `pending-deploys.md` line (migration 0008); note the new columns under PR-22 in `docs/PRODUCTION_READINESS.md`.

## Design-review amendments (override anything above that conflicts)

- **F1 (P9):** review page search error → `<ErrorNote>` + link to the dates page; do not call resolveCart or render "Proceed to checkout".
- **F2 (P8):** rooms page keeps the `role="status"` message shown when every offer is unbookable.
- **F3 (P11):** tests: CreateBooking for a sold-out date → CONFLICT with `details.reason === "SOLD_OUT"`; stale expectedTotalCents → CONFLICT with `details.totalCents` and no reason.
- **F4:** tax ID and company are optional. No change.
