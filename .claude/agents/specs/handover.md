# Handover — GCash / bank transfer with QR, confirmed by front desk

## Questions (ask once; the plan assumes the recommendation)

- **Q1 Existing "Bank deposit" option.** It confirms instantly today. Recommend: it BECOMES "GCash / bank transfer" (pending until confirmed). Alternative: keep both (two bank options, one skips confirmation).
- **Q2 "the email provided".** Recommend: the hotel's payment inbox, set in Setup → Property (no such field today); the guest emails the proof there. Transfer option is hidden until it is set. Alternative: the guest's own email receives instructions (needs outgoing mail).
- **Q3 How long is a room held for an unpaid transfer?** Recommend: until front desk confirms or rejects (no auto-expiry; the Front desk page lists them with booking time, past arrivals flagged). Alternative: auto-release after N hours (no scheduler exists: needs a setting, a script and a cron entry; extra packages).
- **Q4 Amount to transfer.** Recommend: unchanged deposit = first night of each room with taxes, rest at the hotel. Alternative: full total.
- **Q5 System emails.** Recommend: none (front desk replies to the guest's email; guest sees status in My bookings / lookup; works with mail off). Alternative: send a "booking confirmed" email when mail is configured.

## Deps (approval required)

None.

## Header

- **Scope:** user request (online booking: manual transfer, GCash or bank QR, front-desk confirmation). No PR item.
- **Migrations planned:** `0013_transfer_payment` (generated; no hand-written SQL).
- **Routes new:** `/api/public/payment-qr`, `/api/setup/payment-qr`, `/api/setup/payment-qr/delete`, `/api/reservations/confirm-transfer`, `/api/reservations/reject-transfer`. **Pages / nav:** no new page, no nav change.
- **Audit labels:** `reservations.confirmTransfer` "Transfer payment confirmed" · `reservations.rejectTransfer` "Transfer booking rejected" · `setup.uploadPaymentQr` "Payment QR uploaded" · `setup.deletePaymentQr` "Payment QR removed".
- **PII_KEYS:** none (`referenceNo` already keeps last 4; `imageData`, `bankTransferDetails` already redacted).
- **Permissions:** no new key. Confirm = `folio.manage` + `reservations.manage`; reject = `reservations.manage`; QR/email = `setup.manage`.
- **Skills used:** writing-and-executing-plans, brainstorming.
- **Security-sensitive:** P5 (who controls where money goes), P7 (public endpoint), P6/P8 (money).
- **Do not touch:** `booking-engine/ui/AuthPanels.svelte` (uncommitted, unrelated).

## Design (binding)

- New reservation status `PENDING`. Created only by online transfer bookings. It **consumes inventory** (`sold_count`, ARI) like CONFIRMED. Every existing `status === 'CONFIRMED'` guard (check-in, no-show, modify, assign room, night audit) therefore refuses it. Do not widen them.
- PENDING → CONFIRMED (confirm) or CANCELLED (reject). Both act on **all PENDING rooms of the booking** in one transaction.
- Confirm opens each room's primary folio early (check-in reuses it) and appends a `TRANSFER` / `PAYMENT` row with the transaction code as `referenceNo`. Money is recorded once, on the ledger, at confirmation.
- Transaction code unique per property (`booking.transfer_reference`, partial unique index).
- Pay at hotel is unchanged. Old `BANK_TRANSFER` bookings stay CONFIRMED (`transfer_channel` null).

## Packages

```
P1: {
  kind: migration
  files: [src/lib/server/db/schema.ts, src/lib/shared/domain/enums.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    RESERVATION_STATUSES: append 'PENDING' LAST
    TRANSFER_CHANNELS = ['GCASH','BANK'] as const; type TransferChannel
    TRANSFER_CHANNEL_LABEL = { GCASH: 'GCash', BANK: 'Bank transfer' }
    BOOKING_PAYMENT_LABEL.BANK_TRANSFER = 'GCash / bank transfer'   # enum value unchanged
    pgEnum transferChannel = 'transfer_channel'
    property.paymentEmail: text('payment_email') notNull default ''
    booking: transferChannel (nullable), depositDueCents int 'deposit_due_cents' (nullable),
             transferReference text 'transfer_reference' (nullable)
      uniqueIndex 'booking_transfer_reference_uq' (propertyId, transferReference) WHERE transfer_reference IS NOT NULL
      nonNegative 'booking_deposit_due_nn'
    paymentQr 'payment_qr': id pk, propertyId fk notNull, channel notNull, contentType text notNull, bytes bytea notNull, createdAt
      uniqueIndex 'payment_qr_property_channel_uq' (propertyId, channel)
      check 'payment_qr_type_ck' (jpeg|png|webp) · check 'payment_qr_size_ck' octet_length <= 368640
  data: no SQL may USE 'PENDING' (migrator runs in one tx; new enum value unusable there)
  acceptance: schema compiles; only expected type error: TapeChart.svelte barColor lacks PENDING (fixed in P9)
  tests: P15
}

P2: {
  kind: domain-kernel
  files: [src/lib/shared/domain/folio.ts, src/lib/shared/domain/folio.test.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures: export function splitByWeight(amountCents: number, weights: readonly number[]): number[]
    # largest remainder; BigInt for amount*weight; ties → lower index; sum === amountCents;
    # amountCents <= sum(weights) ⇒ share[i] <= weights[i]; sum(weights) === 0 ⇒ all to index 0; weights non-empty
  acceptance: listed cases pass
  tests: (100,[1,1,1])→[34,33,33] · (0,[5,5])→[0,0] · (15000,[10000,20000])→[5000,10000] · (30000,[10000,20000])→weights · one weight · all-zero weights
}

P3: {
  kind: domain-kernel
  files: [src/lib/server/domain/reservations.ts, src/lib/server/domain/folio.ts, src/lib/features/front-desk/check-in/handler.server.ts]
  depends_on: [P1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    NewReservation.status?: 'CONFIRMED' | 'PENDING'            # default CONFIRMED
    CreatedReservation.depositCents: number                    # quoteStay(priceNights(...).slice(0,1), taxRules, guests).totalCents — same as search-availability
    export async function confirmReservation(tx: Tx, res: ReservationRow): Promise<void>   # PENDING → CONFIRMED
    cancelReservation(tx, res, now, opts?: { allowPending?: boolean })   # CONFIRMED only by default; PENDING only with allowPending (reject-transfer); message text unchanged
    export async function ensurePrimaryFolio(tx: Tx, res: Pick<ReservationRow,'id'|'propertyId'|'guestId'|'bookingId'>): Promise<string>
      # return existing isPrimary folio id; else open 'Guest' folio (isPrimary, receivesRoomCharges) with the billing prefill now in check-in
    check-in: replace its billing lookup + openFolio with ensurePrimaryFolio (after the guest update, as today)
  data: callers — createReservation: create-booking, create-reservation, ingest-ota-webhook, sync-ical (none need changes; front-desk ack picks fields, depositCents does not leak);
        cancelReservation: cancel-reservation handler (unchanged: still refuses PENDING), ingest-ota + sync-ical (both pre-check CONFIRMED)
  errors: conflict(`Only pending reservations can be confirmed (current: ${res.status})`)
  acceptance: typecheck; existing check-in ack and folio billing prefill unchanged
  tests: P15 + existing booking-wizard prefill test
}

P4: {
  kind: domain-kernel
  files: [src/lib/shared/domain/transfer.ts, src/lib/shared/domain/transfer.test.ts, src/lib/features/booking-engine/transfer.server.ts]
  depends_on: [P1]
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    interface TransferOption { channel: TransferChannel; qrId: string | null; details: string | null }
    interface TransferInstructions { email: string; options: TransferOption[] }
    transferInstructions(cfg: { paymentEmail: string; bankDetails: string; qrs: readonly { id: string; channel: TransferChannel }[] }): TransferInstructions | null
      # order GCASH, BANK; GCASH needs a QR; BANK needs QR or non-blank bankDetails; details only on BANK (trimmed);
      # null when email blank or no option
    normalizeReference(raw: string): string        # strip all whitespace, uppercase
    paymentQrPath(slug: string, id: string): string   # `/api/public/payment-qr?property=${slug}&id=${id}` (base-less)
    loadTransferInstructions(db: Executor, p: PropertyRow): Promise<TransferInstructions | null>   # never selects bytes
  data: payment_qr (read)
  acceptance: typecheck; unit tests pass
  tests: each null case; GCash-only; bank text only; order; normalizeReference(' 90 1a ') → '901A'
}

P5: {
  kind: contract + handler + route-adapter
  files: [
    src/lib/features/setup/upload-payment-qr/contract.ts, src/lib/features/setup/upload-payment-qr/handler.server.ts,
    src/lib/features/setup/delete-payment-qr/contract.ts, src/lib/features/setup/delete-payment-qr/handler.server.ts,
    src/routes/api/setup/payment-qr/+server.ts, src/routes/api/setup/payment-qr/delete/+server.ts,
    src/lib/features/setup/update-property-settings/contract.ts, src/lib/features/setup/update-property-settings/handler.server.ts,
    src/lib/features/setup/get-setup/contract.ts, src/lib/features/setup/get-setup/handler.server.ts,
    src/lib/shared/domain/audit-labels.ts
  ]
  depends_on: [P1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    UploadPaymentQr = command<{ paymentQrId: string }>()({ name: 'setup.uploadPaymentQr', path: '/api/setup/payment-qr', permission: 'setup.manage', idempotent: true,
      input: z.object({ channel: z.enum(TRANSFER_CHANNELS), imageData: z.base64().min(1).max(MAX_PHOTO_BASE64) }) })
    DeletePaymentQr = command<{ channel: TransferChannel }>()({ name: 'setup.deletePaymentQr', path: '/api/setup/payment-qr/delete', permission: 'setup.manage', input: z.object({ channel }) })
    route upload: staffCommand(UploadPaymentQr, uploadPaymentQr, { maxBodyBytes: MAX_UPLOAD_BODY_BYTES })
    UpdatePropertySettings input + paymentEmail: z.union([z.literal(''), z.email().max(254)]).optional()   # omitted = keep, '' = clear
    GetSetup property + paymentEmail: string; paymentQrs: Record<TransferChannel, string | null>
    audit labels: all four from the Header
  data: upload = lock property FOR NO KEY UPDATE → delete (property, channel) → insert (new id = new URL, busts the 24 h cache);
        sniffImageType on bytes; wrap insert errors as uploadPhoto does (never log bytes)
  security: every statement scoped by actor.propertyId; bytes never in a read model
  errors: invalid('Only JPEG, PNG or WebP images are accepted') · delete with none → notFound('Payment QR')
  acceptance: typecheck; second upload for a channel leaves exactly one row with a new id
  tests: P15
}

P6: {
  kind: handler
  files: [
    src/lib/features/booking-engine/create-booking/contract.ts, src/lib/features/booking-engine/create-booking/handler.server.ts,
    src/lib/features/booking-engine/search-availability/contract.ts, src/lib/features/booking-engine/search-availability/handler.server.ts
  ]
  depends_on: [P3, P4]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    CreateBooking input + transferChannel: z.enum(TRANSFER_CHANNELS).optional()     # ack unchanged
    BANK_TRANSFER: loadTransferInstructions before any write; rooms created with status 'PENDING';
      booking.transferChannel = input; booking.depositDueCents = Σ res.depositCents (server-computed)
    PAY_AT_HOTEL: transferChannel ignored (stored null); CONFIRMED as today
    AvailabilityView.property: replace bankTransferDetails with transfer: TransferInstructions | null
  data: hold → inventory lock order and replay logic unchanged
  errors: invalid('Bank transfer is not available for this property') (instructions null) ·
          invalid('Choose GCash or bank transfer') (channel missing or not offered)
  acceptance: typecheck (checkout page errors expected until P11); transfer booking writes no folio, no payment
  tests: P15, P16
}

P7: {
  kind: contract + handler + route-adapter
  files: [
    src/lib/features/booking-engine/get-payment-qr/contract.ts, src/lib/features/booking-engine/get-payment-qr/handler.server.ts,
    src/routes/api/public/payment-qr/+server.ts,
    src/lib/features/booking-engine/get-confirmation/contract.ts, src/lib/features/booking-engine/get-confirmation/handler.server.ts
  ]
  depends_on: [P4]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    GetPaymentQr = query<{ contentType: PhotoType; bytes: Uint8Array }>()({ name: 'bookingEngine.paymentQr', path: '/api/public/payment-qr', permission: 'public',
      input: z.object({ property: z.string().regex(/^[a-z0-9-]{1,60}$/), id }) })
    route: publicFile(GetPaymentQr, getPaymentQr, { rate: { limit: 600, windowMs: 60_000 } })
    BookingConfirmationView + payment: { bookingCode: string /*booking.confirmationCode, also for room-code lookups*/; channel: TransferChannel; email: string; qrId: string | null; details: string | null; depositDueCents: number } | null
      # set when any returned room is PENDING and the booking has transferChannel; booking found via rows[0].r.bookingId (works for room codes too)
      # depositDueCents is for the whole booking; email = property.paymentEmail ('' if cleared); qrId/details from the booking's channel option, else null
  security: QR handler joins property by slug (like get-photo); confirmation still requires code + last name
  errors: notFound('Payment QR')
  acceptance: typecheck; other property's slug + id → NOT_FOUND
  tests: P15
}

P8: {
  kind: contract + handler + route-adapter
  files: [
    src/lib/features/reservations/confirm-transfer/contract.ts, src/lib/features/reservations/confirm-transfer/handler.server.ts,
    src/lib/features/reservations/reject-transfer/contract.ts, src/lib/features/reservations/reject-transfer/handler.server.ts,
    src/routes/api/reservations/confirm-transfer/+server.ts, src/routes/api/reservations/reject-transfer/+server.ts
  ]
  depends_on: [P2, P3, P4]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    ConfirmTransfer = command<{ reservationId: string; confirmedRooms: number }>()({ name: 'reservations.confirmTransfer', path: '/api/reservations/confirm-transfer',
      permission: 'folio.manage', idempotent: true,
      input: z.object({ reservationId: id, amountCents: positiveCents,
        referenceNo: z.string().max(80).transform(normalizeReference).pipe(z.string().regex(/^[A-Z0-9\-_/]{4,40}$/, 'Enter the transaction code (4–40 letters or digits)')) }) })
    RejectTransfer = command<{ reservationId: string; cancelledRooms: number }>()({ name: 'reservations.rejectTransfer', path: '/api/reservations/reject-transfer',
      permission: 'reservations.manage', input: z.object({ reservationId: id }) })
  data (confirm):
    1 resolve bookingId by (reservationId, propertyId)
    2 lock the booking's PENDING reservations (propertyId) ORDER BY id FOR UPDATE; empty → conflict
      (second concurrent confirm sees none → conflict)
    3 amountCents <= Σ quotedTotalCents of those rooms
    4 pre-check transferReference on another booking → conflict with its code; then UPDATE booking.transferReference; on PG.UNIQUE_VIOLATION (pgErrorCode, $lib/server/db/pg-errors) with constraint 'booking_transfer_reference_uq' → conflict('That transaction code is already recorded on another booking') and NO further queries (tx is aborted); rethrow anything else
    5 shares = splitByWeight(amountCents, quotedTotalCents[])
    6 per room: ensurePrimaryFolio → lockReservationFolios → appendPayment(primary, { method: 'TRANSFER', kind: 'PAYMENT', amountCents: share, referenceNo, staffUserId }) (skip share 0) → confirmReservation
    No inventory touched. Credit balance until nights post is expected (do NOT reuse recordPayment's balance check).
  data (reject): same lock (step 2), then cancelReservation(…, { allowPending: true }) in (roomTypeId, id) order (inventory lock order). No folio, no money.
  security: confirm handler also requires ctx.permissions.has('reservations.manage') else forbidden(); tenant scoping on reservation and booking
  errors: notFound('Reservation') · conflict('This booking is not awaiting payment') ·
          conflict(`Amount is more than the booking total (${formatMoney(total, currency)})`) ·
          conflict(`That transaction code is already recorded on booking ${code}`) · conflict('That transaction code is already recorded on another booking')
  acceptance: typecheck; one payment row per room with share > 0; sum of shares = amountCents
  tests: P15
}

P9: {
  kind: handler                     # staff read models
  files: [
    src/lib/features/reservations/get-reservation/contract.ts, src/lib/features/reservations/get-reservation/handler.server.ts,
    src/lib/features/front-desk/get-daily-ops/contract.ts, src/lib/features/front-desk/get-daily-ops/handler.server.ts,
    src/lib/features/reservations/get-tape-chart/handler.server.ts, src/lib/features/reservations/get-tape-chart/TapeChart.svelte
  ]
  depends_on: [P1]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    webBooking + transferChannel: TransferChannel | null; depositDueCents: number | null; transferReference: string | null;
                 pendingTotalCents: number; pendingRooms: number        # over the booking's PENDING rooms; booking.rooms shape unchanged
    DailyOpsView + timezone: string; awaitingPayment: { reservationId; bookingCode; guestName; checkIn; bookedAt: string /*ISO*/;
                 channel: TransferChannel | null; depositDueCents: number; rooms: number }[]
      # one row per booking with PENDING rooms, any date, oldest first; existing lists unchanged (still exclude PENDING)
    tape chart: add 'PENDING' to the status filter; barColor.PENDING = 'bg-amber-500'
  security: all queries scoped by actor.propertyId
  acceptance: typecheck; TapeChart error from P1 gone; a PENDING stay shows in the unallocated lane
  tests: P15
}

P10: {
  kind: slice-ui
  files: [src/lib/features/booking-engine/ui/TransferInstructions.svelte]
  depends_on: [P4]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures: props { slug; channel: TransferChannel; email: string; qrId: string | null; details: string | null;
                      depositCents: number; currency: string; bookingCode: string | null }
  content:
    - amount; QR <img src={appPath(paymentQrPath(slug, qrId))}> with alt "<channel> QR code" + "Save QR image" (download) link; details pre-line
    - note: "After a successful transfer, email your payment details, including the transaction code (reference number), to {email}. Your booking is not confirmed until our front desk checks the payment."
    - email '': replace the email sentence with "contact the front desk with your transaction code" and omit the mailto link; keep the not-confirmed sentence
    - label the amount "for the whole booking"
    - bookingCode set: "Include booking code {code}." + mailto link with subject "Payment for booking {code}"
    - bookingCode null: "Press Place booking first so your room is reserved, then pay."
  acceptance: typecheck; readable at 360 px (QR max-w, long email wraps)
  tests: manual
}

P11: {
  kind: slice-ui
  files: [
    src/routes/book/[property]/checkout/+page.svelte, src/routes/book/[property]/done/+page.svelte,
    src/lib/features/booking-engine/wizard.ts, src/lib/features/booking-engine/wizard.test.ts
  ]
  depends_on: [P6, P10]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    Draft + transferChannel: TransferChannel | null   (schema .catch(null))
    DoneRecord: replace bankTransferDetails with transfer: { channel; email; qrId; details } | null   (old session records: guard)
    checkout: option shown when view.property.transfer; radios for offered channels only (default first; reset after search() if not offered;
      transfer null → PAY_AT_HOTEL); <TransferInstructions bookingCode={null}>; send transferChannel only for BANK_TRANSFER;
      submit label for transfer "Place booking · <total>"
    done: transfer → heading and <title> "Booking received — awaiting payment confirmation" (amber), <TransferInstructions bookingCode=…>,
      balance at the hotel line kept; pay at hotel unchanged
  acceptance: typecheck; transfer flow never shows "Booking confirmed"
  tests: parseDraft keeps 'GCASH', drops unknown channel to null; update complete() fixture
}

P12: {
  kind: slice-ui
  files: [
    src/lib/features/booking-engine/ui/BookingLookup.svelte,
    src/routes/book/[property]/confirmation/+page.svelte,
    src/routes/book/[property]/account/+page.svelte
  ]
  depends_on: [P7, P10]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    lookup: PENDING room status reads "awaiting payment confirmation"; booking.payment → <TransferInstructions bookingCode={booking.payment.bookingCode}>
    confirmation page: "Your booking is already confirmed. …" → "You already made this booking. Enter your last name to view it."
    account: booking with a PENDING room → "Awaiting payment confirmation" + link "Payment instructions" to appPath(`/book/{slug}/confirmation?code=…`)
  acceptance: typecheck
  tests: manual
}

P13: {
  kind: slice-ui
  files: [src/routes/(app)/setup/+page.svelte, src/lib/features/setup/upload-payment-qr/PaymentQrManager.svelte]
  depends_on: [P4, P5]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    Property form + "Payment email" (type=email), hint: "Guests email their transfer proof here. Required to offer GCash / bank transfer."
    bank details hint rewritten: transfer bookings stay pending until front desk confirms
    PaymentQrManager props { slug; qrs: Record<TransferChannel, string | null> }: per channel preview, file input (toUploadJpeg from ../upload-photo/resize),
      Remove with confirm(); createAction(..., { invalidates: ['app:setup'] }); <ErrorNote>
  acceptance: typecheck; a QR uploaded here scans from the checkout page (manual)
  tests: manual
}

P14: {
  kind: slice-ui
  files: [
    src/lib/features/reservations/confirm-transfer/ConfirmTransferForm.svelte,
    src/routes/(app)/reservations/[id]/+page.svelte,
    src/routes/(app)/+page.svelte
  ]
  depends_on: [P8, P9]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    ConfirmTransferForm props { reservationId; channel; depositDueCents; totalCents; rooms: number; currency; canConfirm; canReject }
      Transaction code (required) · MoneyInput amount prefilled with deposit · warning (not a block) when below deposit ·
      "Confirm payment & booking" · "Reject booking" with confirm(); both say "all N rooms" when rooms > 1; <ErrorNote>
    detail page: show form when status PENDING (canConfirm = folio.manage && reservations.manage; canReject = reservations.manage);
      online booking card: channel, deposit due, transaction code; keep old "Post it to the folio after check-in" hint only when transferChannel is null
    front desk page: section "Awaiting transfer payment" (rows link to the reservation; channel, deposit, formatDateTime(bookedAt, timezone);
      flag "arrival passed" when checkIn < businessDate); hidden when empty
  acceptance: typecheck; fits 1263 px without scrolling the nav
  tests: manual
}

P15: {
  kind: test
  files: [src/lib/server/transfer-booking.integration.test.ts]
  depends_on: [P5, P6, P7, P8, P9]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:   # executors + makeProperty; exact cents (Std 100.00 + 10% → 11000 per night)
    1 transfer booking → PENDING, sold_count +1, depositDueCents 11000 per room, no folio/payment
    2 pay at hotel stays CONFIRMED; transfer rejected without email, without channel, with unoffered channel; nothing written
    3 confirm → CONFIRMED, one TRANSFER payment with the normalized code, folio balance = -amount; code on booking; audit row with code cut to last 4
    4 2-room booking, amount 22000 → 11000 + 11000 on separate folios; total+1 → CONFLICT, nothing written
    5 check-in after confirm reuses the folio (one primary folio); NIGHTLY balance = charges - deposit
    6 race: two confirms (Promise.all) → one succeeds, one CONFLICT, one payment
    7 race: two bookings confirmed with the same code → one succeeds, other CONFLICT and stays PENDING with no folio
    8 reject → CANCELLED, sold_count back to 0, no folio; confirm after reject → CONFLICT
    9 PENDING: check-in, no-show, modify, assign room, reservations.cancel → CONFLICT; night audit leaves a past-arrival PENDING alone; sold-out for a second guest
    10 roles: FRONT_DESK may confirm; POS / REVENUE_MANAGER forbidden; reservations.manage without folio.manage forbidden
    11 tenant: other property's admin → NOT_FOUND on confirm/reject; payment QR with wrong slug → NOT_FOUND
    12 paymentEmail kept when omitted, cleared by '' (search then returns transfer: null), invalid address → VALIDATION; QR: replace keeps one row with new id; non-image → VALIDATION; delete removes the option from search
    13 read models: daily ops awaitingPayment (one row per booking), tape chart includes PENDING, confirmation.payment set then null after confirm
  acceptance: file passes
}

P16: {
  kind: test
  files: [src/lib/server/booking-wizard.integration.test.ts, src/lib/server/access.integration.test.ts]
  depends_on: [P5, P6, P7, P8, P9]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:
    wizard: transfer cases need paymentEmail + transferChannel 'BANK'; publicBank reads property.transfer?.options BANK details ?? null;
      webBooking expectations gain the five new keys; audit/prefill test (~line 229) confirms the transfer before check-in
    access: pin 5 new contracts; public list + 'bookingEngine.paymentQr'; contract count 68 → 73
  acceptance: both files pass; pms, pricing, hotel-page, reset-operational-data, guest-account tests pass unmodified
}
```

## Waves

| Wave | Packages | Orchestrator steps |
| --- | --- | --- |
| 1 | P1, P2 | after: `drizzle-kit generate --name=transfer_payment`; migrate the test DB |
| 2 | P3, P4, P5 | |
| 3 | P6, P7, P8, P9, P10 | |
| 4 | P11, P12, P13, P14, P15, P16 | after: full suite, docker |

Expected interim type errors: TapeChart (after P1, fixed P9), checkout/done (after P6, fixed P11), wizard test (P16).

**Hot-files:** `schema.ts`, `enums.ts` → P1 (W1) · `server/domain/reservations.ts`, `folio.ts` → P3 (W2) · `audit-labels.ts` → P5 (W2). Untouched: `cqrs/*`, `audit/record.ts`, `(app)/+layout.svelte`, `testkit.ts`, `seed.ts`, `package.json`, `docker-compose.yml`.

## Backward compatibility

- `PENDING` in `ReservationStatus`: search filter + reservations dropdown pick it up; StatusBadge already styles it; CSV export prints it; insights and daily-ops lists exclude it (intended); TapeChart → P9.
- `AvailabilityView.property.bankTransferDetails` removed: callers checkout page (P11), booking-wizard test (P16).
- `bookingEngine.book`: BANK_TRANSFER now needs `transferChannel` (an open old tab gets "Choose GCash or bank transfer" after reload-less submit).
- Properties with bank details but no payment email lose the option until the email is set (deploy note).
- `reset-operational-data`: new columns go with `booking`; `payment_qr` is configuration and survives.

## Assumptions

- QR shown at checkout (as asked) with "place booking first", and again on the done and lookup pages.
- GCash needs a QR; bank needs a QR or the existing bank text. No separate GCash account-number field.
- Recorded as payment method `TRANSFER`; GCash vs bank lives on the booking.
- Guest does not type the transaction code in the app; staff records it from the email.
- A guest account may hold at most 2 unpaid transfer bookings per property; the next is refused until one is confirmed or rejected.
- Confirm / reject act on the whole booking; audit row attaches to the reservation used.
- With several rooms, the payment is credited to each folio in proportion to the room totals, not each room's own first night.
- Amount may be below the deposit (warning) but never above the booking total.
- A mistyped code stays on the booking; money is corrected with ledger void (no edit screen).
- Cancelling a confirmed booking leaves the credit on its open folio; refund from the folio ledger.

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
node22 'npx drizzle-kit generate --name=transfer_payment'                      # after wave 1
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate'               # before wave 4 tests
node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'
docker compose up -d --build
```

Manual, `http://localhost:8088`: Setup → Property set payment email, upload both QRs → book with GCash on `/book/<slug>` (done page: not confirmed, QR, note) → Front desk lists it → confirm with a code → folio shows the TRANSFER payment → guest lookup shows CONFIRMED. Screenshots: front desk and reservation detail at 1263 px; checkout at 360 px.

Close-out (orchestrator): `PROJECT_CONTEXT.md` §5 + `docs/ARCHITECTURE.md`: "PENDING reservations consume inventory; only confirm/reject transfer leaves that state"; README note on transfer setup; pending-deploys (0013).
