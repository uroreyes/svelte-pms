# Handover — temporary room holds + idempotent online booking

## Header

- **Scope:** user request 2026-12-26 (public booking flow). Touches PR-14 (hold abuse limits; CAPTCHA stays open) and removes the PR-12 idempotency `shortcut:` in checkout. Neither PR item is closed. Previous plan: `handover-hotel-page.md`.
- **Baseline:** working tree as it is (uncommitted hotel page, picker modal, guest theme, bank deposit). Never restore from HEAD.
- **Migration:** `0010_booking_holds` (no hand-written SQL).
- **New contract (1):** `bookingEngine.hold` `POST /api/public/holds` (public). Access test 66 → 67.
- **Audit label:** `bookingEngine.hold` 'Room hold changed' (never written, see P6). **PII_KEYS:** none. **Nav / pages:** none new.
- **Skills used:** writing-and-executing-plans, brainstorming.
- **Security-sensitive:** P3 (client address), P6 (anonymous inventory locking), P9 (replay), P11/P12.
- **Deps:** none.

## Design (binding)

DECISION: hold storage
- A. Hold rows with `expires_at`; availability = `available - sold - active held`. Expiry needs no job.
- B. Increment `sold_count` at hold time + sweeper. Needs a scheduler (PR-05 open); stale counts if it stops.
- RECOMMEND: A.

DECISION: idempotency key
- A. Client-generated `holdId` (UUID, in the sessionStorage draft) keys both hold and booking. No generic table.
- B. `Idempotency-Key` in the CQRS executors for every command. New table + client changes; covers staff money commands.
- RECOMMEND: A now, B as follow-up. QUESTION: Q1.

Rules:

| Topic | Rule |
| --- | --- |
| Hold command | Declarative: "my hold is exactly these rooms and dates". Create, change, release (`[]`), refresh are one command. Replay = same state |
| Timer | Starts when the hold is created. Changes and replays do not extend it. Restarts only after expiry. Emptying the cart releases the rooms but keeps the row and its `expiresAt` |
| Duration | `property.hold_minutes`, 1–60, default 10, edited in Setup |
| Clock | Expiry uses the DB clock (`now()`) only. Client gets `expiresInSeconds` and counts from its own clock; no server timestamp reaches the browser |
| Lock order | hold row → inventory (room type id, date). Extends PROJECT_CONTEXT §5 |
| Own hold | Never counts against its owner (search, calendar, hold, booking) |
| Who is blocked by holds | Public search/calendar, other guests, front desk create / modify / move. Staff grid shows them |
| Who is not | OTA webhook + iCal import (`flag`), ARI push, iCal export, block-room, manager allotment edits. Booking still re-checks, so no oversell |
| Booking replay | Same `holdId` + same payload → original ack, no writes. Different payload → 409 with `bookedCode`. Checked before expiry and date checks. Window ≥ 24 h |
| Expired | Booking with an expired or unknown `holdId` → 409 `{ expired: true }`, even if rooms are still free |
| Multiple tabs | New tab = own draft = own hold (competes with the first). Duplicated tab shares `holdId`, last write wins; booking still verifies inventory |
| Cleanup | Opportunistic delete of holds expired > 24 h, inside the hold command |

## Packages

```
P1: {
  kind: migration
  files: [src/lib/server/db/schema.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    property add: holdMinutes: integer('hold_minutes').notNull().default(10); check property_hold_minutes_ck: BETWEEN 1 AND 60
    export const bookingHold = pgTable('booking_hold'):
      id uuid primaryKey (client-supplied, NO defaultRandom) · propertyId → property.id notNull · checkIn day · checkOut day ·
      expiresAt 'expires_at' timestamptz notNull · clientHash 'client_hash' text notNull default '' ·
      requestHash 'request_hash' text null · result jsonb null · createdAt
      index booking_hold_property_expires_idx (propertyId, expiresAt); check booking_hold_dates_ck: check_out > check_in
    export const bookingHoldRoom = pgTable('booking_hold_room'):
      holdId 'hold_id' → bookingHold.id onDelete cascade notNull · roomTypeId → roomType.id notNull · quantity integer notNull
      primaryKey (holdId, roomTypeId); index booking_hold_room_type_idx (roomTypeId); check booking_hold_room_quantity_ck: quantity > 0
  data: existing rows take hold_minutes = 10. Holds are NOT added to the operational reset (transient; no FK to deleted tables).
  acceptance: typecheck passes on schema.ts; generated SQL has both tables, the column and the checks
  tests: P13
}

P2: {
  kind: domain-kernel            # pure
  files: [src/lib/shared/domain/availability.ts, src/lib/shared/domain/availability.test.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    DayInventory add: heldCount?: number        # rooms in other guests' active holds
    remainingOf(day: Pick<DayInventory, 'availableCount' | 'soldCount' | 'heldCount'>): number   # max(0, available - sold - (held ?? 0))
    evaluateStay: signature unchanged
  callers: export-ical, ari.server, get-inventory-grid use remainingOf; no heldCount there unless passed → unchanged
  acceptance / tests: held reduces remaining and `remaining` in the verdict; sold 1 + held 1 of 2 → SOLD_OUT; absent heldCount = old results
}

P3: {
  kind: domain-kernel            # CQRS kernel
  files: [src/lib/server/cqrs/execute.ts, src/lib/server/cqrs/endpoint.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    PublicCommandCtx add: clientKey?: string | undefined       # caller's network address; used only for abuse caps
    executePublicCommand(contract, handler, raw, ctx: { db: DB; now?: Date; clientKey?: string })  → passes ctx.clientKey to the handler
    publicCommand adapter: passes clientKey: event.getClientAddress()
  security: clientKey never reaches recordAudit
  callers: executePublicCommand in tests and api/public/channels/webhook/+server.ts: optional field, no change
  acceptance: typecheck; endpoint.test.ts and security tests pass unmodified
}

P4: {
  kind: domain-kernel            # module-level pure wizard state
  files: [src/lib/features/booking-engine/wizard.ts, src/lib/features/booking-engine/wizard.test.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    Draft add: holdId: string                    # draftSchema: z.uuid().catch('')
    export function newHoldId(): string          # RFC 4122 v4 from crypto.getRandomValues (randomUUID is absent on plain-http LAN)
    export function formatCountdown(seconds: number): string   # 600 → '10:00', 61 → '1:01', <= 0 → '0:00'
  acceptance / tests: newHoldId passes z.uuid() and differs per call; invalid stored holdId → ''; EMPTY fixture gains holdId ''; formatCountdown cases
}

P5: {
  kind: domain-kernel
  files: [src/lib/server/domain/inventory.ts, src/lib/server/domain/reservations.ts, src/lib/features/booking-engine/holds.server.ts]
  depends_on: [P1, P2]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    inventory.ts:
      heldByDate(db: Executor, roomTypeIds: readonly string[], from: IsoDate, toExclusive: IsoDate, excludeHoldId?: string): Promise<Map<string, number>>
        # key `${roomTypeId}|${date}`; booking_hold_room ⋈ booking_hold where expires_at > now(), overlapping [from, toExclusive), id <> excludeHoldId; sum quantity per night
      readInventory(db, propertyId, from, toExclusive, roomTypeIds?, holds?: { excludeHoldId?: string | undefined })
        # heldCount filled only when `holds` is passed; omitted = today's behaviour
    reservations.ts:
      NewReservation add: holdId?: string | undefined      # the caller's own hold, not counted
      createReservation: overbookPolicy 'reject' → after lockInventory, heldByDate (separate statement) → heldCount on days before evaluateStay.
        'flag' → holds ignored (overbooked stays a physical-oversell flag)
      moveInventory: added nights require availableCount - soldCount - held > 0; same 'SOLD_OUT' error and message
    holds.server.ts:
      lockHold(tx: Tx, propertyId: string, holdId: string): Promise<LockedHold | null>
        # SELECT … FOR UPDATE scoped by (id, propertyId)
        # LockedHold { id; active: boolean (expires_at > now()); result: CreatedBooking | null; requestHash: string | null }
  data: locks unchanged; heldByDate must run AFTER the FOR UPDATE so it sees the previous lock holder's commit
  callers (createReservation): create-reservation (reject → now respects holds), create-booking (P9), ingest-ota-webhook + sync-ical (flag → unchanged)
  callers (moveInventory): modify-reservation, move-room → can now get SOLD_OUT from a guest hold
  callers (readInventory): search, calendar, grid (P8 opt in); export-ical, process-outbox (unchanged)
  unchanged: releaseInventory, lockInventory, consumeInventory, apply-patch, block-room, unblock-room
  acceptance: typecheck; pms / pricing / daily-ops integration tests pass unmodified
  tests: P13
}

P6: {
  kind: contract + handler + route-adapter
  files: [
    src/lib/features/booking-engine/hold-rooms/contract.ts, src/lib/features/booking-engine/hold-rooms/handler.server.ts,
    src/lib/features/booking-engine/hold-rooms/hold-cart.ts, src/routes/api/public/holds/+server.ts,
    src/lib/server/audit/record.ts, src/lib/shared/domain/audit-labels.ts
  ]
  depends_on: [P1, P3, P4, P5]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export interface HeldRooms { expiresInSeconds: number | null; renewed: boolean; bookedCode: string | null }
    export const HoldRooms = command<HeldRooms>()({ name: 'bookingEngine.hold', path: '/api/public/holds', permission: 'public',
      input: { property: slug regex, holdId: id, checkIn: isoDate, checkOut: isoDate, roomTypeIds: z.array(id.transform((v) => v.toLowerCase())).max(5) } })   # repeats = quantity; group, sort and map keys use the lowercased value
    export const MAX_HELD_ROOMS_PER_CLIENT = 10
    export const holdRooms: PublicCommandHandler<typeof HoldRooms>
    route: export const POST = publicCommand(HoldRooms, holdRooms, { rate: { limit: 30, windowMs: 60_000 } })
    hold-cart.ts: export function holdCart(slug: string, holdId: string, checkIn: string, checkOut: string, rooms: CartEntry[]): Promise<ApiResult<HeldRooms>>   # send(HoldRooms, …)
  handler order (binding):
    1 loadPropertyBySlug; delete this property's holds with expires_at < now() - interval '1 day'
    2 if clientKey: clientHash = sha256 hex; pg_advisory_xact_lock(hashtext(clientHash))
    3 roomTypeIds empty: lockHold → result ? return { bookedCode } : delete only its booking_hold_room rows, keep booking_hold and expiresAt → { expiresInSeconds: null }
      (renewed = true later only if the expired hold still had room rows)
    4 else: lockHold; if result → { expiresInSeconds: null, bookedCode: result.confirmationCode } (input ignored, so a booked hold answers even after midnight);
      then validateStay, checkIn >= businessDate, and reject diffDays(businessDate, checkIn) > CALENDAR_MAX_AHEAD_DAYS (from ../get-calendar/contract) with
      invalid('Check-in is too far ahead') before any other date arithmetic; if no row, insert ON CONFLICT DO NOTHING (expiresAt = now() + holdMinutes) and lockHold again;
      still null → notFound('Booking session')
    5 cap: rooms in other active holds with same clientHash and property + requested > MAX → throw
    6 every roomTypeId belongs to the property; per type in id order: lockInventory → heldByDate(exclude holdId) → evaluateStay; verdict.remaining >= quantity
    7 replace booking_hold_room rows; update checkIn / checkOut; expiresAt only when the existing hold was expired (renewed = true); return remaining seconds from RETURNING
    Any failure rolls back: the previous hold stays as it was.
  data: advisory → hold row → inventory; reuses lockInventory, heldByDate, evaluateStay, validateStay, businessDate, lockHold
  security:
    - public; property-scoped; raw address never stored or logged
    - shortcut: comment — per-address cap is bypassed by rotating addresses (incl. within an IPv6 /64); add CAPTCHA (PR-14)
    - record.ts isNoop: command 'bookingEngine.hold' → true (anonymous, transient; would flood the append-only audit);
      'bookingEngine.book' with result.replayed === true → true
  errors:
    notFound('Property' | 'Room type' | 'Booking session')
    invalid('Check-in cannot be in the past' | 'Check-in is too far ahead') · validateStay messages
    conflict(verdict.message, { reason, date }) · conflict(`Only ${n} left of ${type.name}`, { reason: 'SOLD_OUT' })
    DomainError('RATE_LIMITED', 'Too many rooms are being held from your network — try again in a few minutes')
  acceptance: rules table rows "Hold command", "Timer", "Who is blocked" hold
  tests: P13
}

P7: {
  kind: contract + handler + slice-ui        # one concern: configurable duration
  files: [
    src/lib/features/setup/update-property-settings/contract.ts,
    src/lib/features/setup/get-setup/contract.ts, src/lib/features/setup/get-setup/handler.server.ts,
    src/routes/(app)/setup/+page.svelte
  ]
  depends_on: [P1]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    UpdatePropertySettings.input add: holdMinutes: z.number().int().min(1).max(60).optional()      # omitted = keep; handler unchanged
    SetupView.property add: holdMinutes: number
    Setup property form: number input "Room hold time (minutes)", min 1, max 60, hint "How long the online booking page reserves a guest's rooms."
  callers: additive; booking-wizard test unaffected
  acceptance: value persists across reload; 0 and 61 rejected
  tests: P13
}

P8: {
  kind: contract + handler + slice-ui        # one concern: read models subtract holds
  files: [
    src/lib/features/booking-engine/search-availability/contract.ts, src/lib/features/booking-engine/search-availability/handler.server.ts,
    src/lib/features/booking-engine/get-calendar/contract.ts, src/lib/features/booking-engine/get-calendar/handler.server.ts,
    src/lib/features/booking-engine/get-calendar/BookingCalendar.svelte,
    src/lib/features/inventory/get-inventory-grid/contract.ts, src/lib/features/inventory/get-inventory-grid/handler.server.ts,
    src/routes/(app)/inventory/+page.svelte
  ]
  depends_on: [P5]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    SearchAvailability.input, GetBookingCalendar.input add: holdId: id.optional()
    handlers: readInventory(…, { excludeHoldId: input.holdId })
    BookingCalendar props add: holdId?: string        # sent with the query
    InventoryCell add: heldCount: number; grid handler: readInventory(…, {}) → heldCount ?? 0
    grid page: title "{sold} sold · {held} held of {available}…"; "{n} held" line in the cell only when > 0
  callers: all new inputs optional
  acceptance: another guest's hold lowers maxRooms / fewLeft / calendar `open`; the owner's does not; grid remaining deducts holds; fits 1263 px
  tests: P13
}

P9: {
  kind: contract + handler
  files: [src/lib/features/booking-engine/create-booking/contract.ts, src/lib/features/booking-engine/create-booking/handler.server.ts]
  depends_on: [P1, P5]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    CreateBooking.input add: holdId: id.optional()
    CreatedBooking add: replayed?: true
  handler order:
    1 loadPropertyBySlug; holdId ? lockHold (before any write)
    2 hold.result: requestHash === sha256(JSON.stringify(parsed input)) → return { ...result, replayed: true };
      else conflict(`You already booked with this session. Your booking code is ${code}.`, { bookedCode: code })
    3 holdId && !hold?.active → conflict('Your session has expired — refresh to continue', { expired: true })
    4 existing validations and writes; createReservation gets holdId
    5 holdId: delete its booking_hold_room rows; set result (the ack, no PII) + requestHash — same transaction
  data: hold row → inventory (room type id order, as today)
  security: holdId alone returns the booking code (never totals or PII); the full ack needs holdId + identical payload. holdId is a bearer secret and appears in query-string access logs: accepted. Hold of another property → treated as unknown
  acceptance: double submit, concurrent submit and retry-after-lost-response create exactly one booking; without holdId behaviour is unchanged
  tests: P13
}

P10: {
  kind: slice-ui
  files: [src/lib/features/booking-engine/ui/HoldTimer.svelte]
  depends_on: [P4]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    props: { deadline: number | null; onrefresh: () => void | Promise<void> }      # deadline = Date.now()-based ms
  rules:
    - null → render nothing, no timer; else "Rooms held for {formatCountdown(s)}" (role="timer"), 1 s interval recomputed from the deadline, cleared on destroy
    - at 0: modal <dialog role="alertdialog">, heading "Your session has expired", text "We are no longer holding your rooms. Your details are kept.",
      one button "Refresh" → onrefresh(); Escape does not dismiss (preventDefault on cancel is not enough in Chrome: on `close`, call showModal() again while remaining time is 0); closes when a future deadline arrives
  acceptance: typecheck; labelled, focus lands on Refresh
}

P11: {
  kind: slice-ui
  files: [src/routes/book/[property]/+page.svelte]
  depends_on: [P6, P8, P10]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  rules:
    - every SearchAvailability call and <BookingCalendar> get holdId (draft.holdId || undefined)
    - addRoom: search → resolveCart → draft.holdId ||= newHoldId() → holdCart(new cart, picked dates). Apply draft/cart and close only on ok.
      On 409: pickProblem = error.message + " Choose other dates or another room.", clear pickIn/pickOut, remount the calendar ({#key}) so it refetches
    - remove: setCart, then holdCart with the rest (empty list releases, deadline = null); on 409 run search() again
    - load: after search(), if draft.holdId → holdCart(kept, even when empty); 409 → search() once more and show the notice
    - stale stored dates that get reset to today: also empty draft.rooms (never hold dates the guest did not pick)
    - any bookedCode → clearDraft, stop the saveDraft effect (guard flag), goto confirmation?code=…&booked=1 (appPath, replaceState)
    - ok → deadline = Date.now() + expiresInSeconds * 1000; renewed → notice "Your session had expired. Your rooms are held again."
    - <HoldTimer> in the bottom bar; onrefresh = search() then hold again; dropped rooms use the existing notice + " Choose other dates or another room with Book now."
    - one hold request in flight at a time (disable Add / Remove / Continue while waiting)
  errors: <ErrorNote> / existing pickProblem; RATE_LIMITED shown as is
  acceptance: adding a room holds it; removing releases it; reload keeps cart and remaining time; expiry → dialog → Refresh re-holds with data intact
  tests: P4; manual
}

P12: {
  kind: slice-ui
  files: [src/routes/book/[property]/checkout/+page.svelte, src/routes/book/[property]/confirmation/+page.svelte]
  depends_on: [P6, P8, P9, P10]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  rules:
    - load: draft.holdId ||= newHoldId(); holdCart FIRST, then search(holdId)
        bookedCode → clearDraft (keep the `booked` guard), goto confirmation?code=…&booked=1
        409 → search(holdId), resolveCart, holdCart the kept rooms, backToHotel(notice asking for other dates or another room); nothing dropped → backToHotel(error.message)
        other error → ErrorNote + Retry button
    - <HoldTimer deadline={pending ? null : deadline} onrefresh={the load sequence}> near the heading
    - CreateBooking payload adds holdId; delete the `shortcut:` idempotency comment
    - errors: check details.expired and details.bookedCode FIRST and return without calling search() (today every CONFLICT calls it)
    - errors: details.expired → deadline = Date.now() (dialog) · details.bookedCode → same redirect as above · sold out → backToHotel (as today)
      NETWORK → 'We could not confirm whether your booking went through. Press Confirm booking again — you will not be booked twice.'
    - keep every typed field: the draft is never cleared except on success / bookedCode
    - confirmation page: booked=1 → role="status" line "Your booking is already confirmed. Enter your last name to view it."
  security: holdId only in sessionStorage, request bodies and the availability/calendar query string; no PII in URLs
  acceptance: retry after a dropped response ends on the done page with one booking; expired session cannot confirm; data survives Refresh and F5
  tests: P4; manual
}

P13: {
  kind: test
  files: [src/lib/server/booking-hold.integration.test.ts, src/lib/server/access.integration.test.ts]
  depends_on: [P6, P7, P8, P9]       # 0010 applied to the test DB
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  notes: expiry is DB-clock → expire with `update booking_hold set expires_at = now() - interval '1 second'`; business date still comes from NOW
  tests:
    - hold on the last room: sold_count unchanged; other guest's HoldRooms and CreateBooking → CONFLICT SOLD_OUT; search/calendar closed for others, open for owner; grid heldCount 1, remaining 0
    - races (Promise.allSettled): two holds for the last room → exactly one; hold vs booking without holdId → exactly one
    - idempotent hold: same input twice + concurrently → one row, same quantity, same expires_at
    - change releases the old room type; [] releases rooms and re-add keeps expires_at; partial failure keeps the previous hold unchanged; quantity 2 with 1 free → CONFLICT
    - front desk create and modify blocked by a hold; OTA webhook CREATED with overbooked false, then the holder's booking → SOLD_OUT; exportIcal shows no block for a hold
    - expiry: frees inventory for others; holder's booking → CONFLICT { expired: true }, no rows written; re-hold → renewed true; re-hold when taken → SOLD_OUT
    - check-in beyond CALENDAR_MAX_AHEAD_DAYS → VALIDATION, no inventory rows; duration: default ≈ 600 s; setting 1 → 55 < s <= 60; setting 0 / 61 → VALIDATION; FRONT_DESK cannot change it
    - booking replay: sequential, concurrent and after expiry → identical code + totals, one booking, sold_count 1, one 'bookingEngine.book' audit row;
      changed payload → CONFLICT with bookedCode; HoldRooms after booking → bookedCode, even with a past check-in (NOW advanced)
    - cap: 10 rooms per clientKey, the 11th → RATE_LIMITED (also in parallel); another clientKey succeeds
    - tenant: foreign roomTypeId → NOT_FOUND; property A's holdId on property B → NOT_FOUND (hold) / expired CONFLICT (book)
    - no audit_event for 'bookingEngine.hold'
    - access test: 67 contracts, public list + 'bookingEngine.hold', EXPECTED map + 1
  acceptance: files pass; all other tests pass unmodified
}
```

## Waves

| Wave | Packages | Orchestrator steps before it |
| --- | --- | --- |
| 1 | P1, P2, P3, P4 | — |
| 2 | P5, P7, P10 | `drizzle-kit generate --name=booking_holds`, check SQL, migrate test DB |
| 3 | P6, P8, P9 | — |
| 4 | P11, P12, P13 | — |

**Hot-files:** `schema.ts` P1 · `cqrs/*` P3 · `server/domain/*` P5 · `audit/record.ts`, `audit-labels.ts` P6 · `access.integration.test.ts` P13. Untouched: `enums.ts`, `testkit.ts`, `seed.ts`, `package.json`, compose, nginx.

## Backward compatibility

- All new inputs and parameters are optional: `CreateBooking.holdId`, search / calendar `holdId`, `holdMinutes`, `readInventory` `holds`, `NewReservation.holdId`, `clientKey`. Existing tests and `seed-demo` callers unaffected.
- `InventoryCell.heldCount` new: only producer is the grid handler.
- Behaviour change: front desk create / modify / move can report sold out for up to `hold_minutes` while a guest holds the room.
- Stored drafts without `holdId` parse to ''.

## Questions (ask once; recommendations are what is planned)

- **Q1 Idempotency scope.** "In general": A = online booking only (hold + confirm), B = also staff money actions (payments, refunds, POS charges, front-desk reservations), which today double-post if retried. **Recommend A now, B as a separate follow-up** (about 4 more packages). Public confirm and hold are covered by A.
- **Q2 Holds vs staff and OTAs.** **Recommend:** holds block front desk and show in the grid; OTA/iCal bookings are still accepted (already sold) and holds are not pushed to channels. Consequence: an OTA sale can still take a held room; the guest is then told it is sold out.
- **Q3 Timer on cart/date change.** **Recommend:** do not restart (otherwise a room can be held forever by re-adding).
- **Q4 "Configurable in backend".** **Recommend:** Setup → Property, per property, 1–60 min, default 10. Alternative: server env variable.
- **Q5 Abuse limits.** **Recommend:** 10 rooms held per network address, 30 hold requests/min, CAPTCHA later (PR-14). Guests sharing one address share the 10.

## Assumptions

- "Refresh" = the dialog button re-reserves in place; a browser reload does the same. Typed data lives in the tab's sessionStorage, so closing the tab loses it (as today).
- `holdId` stays optional on `CreateBooking`: a caller without it gets today's behaviour (inventory-checked, not idempotent). The booking page always sends it.
- Agreement checkbox is not kept across reload (as today).

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
node22 'npx drizzle-kit generate --name=booking_holds'      # after wave 1
node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'
docker compose up -d --build
```

Manual, `http://localhost:8088`:
- Setup: hold time 1 minute.
- Two private windows on `/book/harbor-house`: A takes the last room of a type → B sees it unavailable for those dates.
- A waits 1 minute → dialog → Refresh: form data intact. Repeat after B took the room → A is told to pick other dates or another room.
- Checkout: block the confirm response in dev tools, press Confirm again → one booking.
- Inventory grid shows "held".
- Screenshots: hotel bottom bar, checkout, expiry dialog at 1263 px and 390 px.
- Restore hold time to 10.

Close-out (orchestrator): README (hold setting); PROJECT_CONTEXT §5 (lock order hold → inventory; holds count in availability); `docs/ARCHITECTURE.md` decisions above; PR-14 note in readiness doc; `pending-deploys.md` (migration 0010); Obsidian log.
