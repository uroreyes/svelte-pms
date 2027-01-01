# Handover: room occupancy limits + additional-person charges

**Plan file:** `.claude/agents/specs/handover-occupancy.md`. Every agent on this task reads THIS file. `.claude/agents/specs/handover.md` is an unrelated, uncommitted go-live plan: do not read it as the plan, do not edit it.

## Header

- **Scope:** occupancy limit per room type (shared max + optional adult / child caps), editable; included guests + extra charges per rate plan, editable; per-night price breakdown stored and shown everywhere a stay price is shown.
- **Source:** user request (no PR-xx item). Spec line 23 ("base occupancy, max occupancy").
- **Migration:** `0015_occupancy_breakdown`. The go-live plan also wants the next number: whichever lands second regenerates as `0016_*`.
- **New routes / pages / nav / slices:** none.
- **Audit labels:** none new (`setup.updateRoomType` → "Room type changed" already exists). **PII_KEYS:** none.
- **Skills used:** `writing-and-executing-plans`.
- **Security-sensitive packages:** P4, P5 (money), P6, P7 (public queries), P8 (tenant-scoped setup write).
- **Machine:** macOS, Docker works. Vault: `/Users/marklesterreyes/Development/obsi-uro/svelte-pms`. The WSL and "not a git repository" remarks in PROJECT_CONTEXT do not apply.

### Settled decisions (final)

| # | Rule |
| --- | --- |
| D1 | Existing room types and rate plans keep their values. 6 / 4 / 0 are defaults for NEW ones only. No data migration. |
| D2 | One shared maximum, one shared included count. Adults fill included places first (`extraGuests`). Optional nullable caps per room type: max adults, max children. |
| D3 | Charge = per additional guest per night, inside the taxed nightly rate. |
| D4 | Maximum + caps on `room_type`; included + charges on `rate_plan`. |
| D5 | `reservation_night.rate_cents` stays the all-in nightly price and the source of truth. Breakdown columns explain it and must add up to it. |
| D6 | Rows from before this change have NULL breakdown. They are shown as one line "Room rate"; nothing is invented, nothing is backfilled. |
| D7 | One ROOM folio item per night stays. The extras go into its description, which is immutable. NOT a join to `reservation_night`: an in-house party change re-prices that row after the night was posted, so a derived line could contradict the invoice. Amounts are plain decimals (`toDecimalString`), because `postRoomNights` has no currency. |
| D8 | Display adds up gross: Σ nightly lines + exclusive taxes = total. Price-inclusive taxes are listed as "(included)" and not added. |
| D9 | Modify checks occupancy only when party or room type changes. Date-only, plan-only and re-price-only changes of an over-limit booking pass. A party change that is still over the limit is rejected. |
| D10 | Lowering the maximum below the included guests of an ACTIVE rate plan → 409 that names the plans. Inactive plans are checked by `upsertRatePlan` when re-enabled (already does). `base_occupancy` follows down automatically (CHECK `room_type_occupancy_ck`). |
| D11 | `base_occupancy` = "included guests" of a new room type; it seeds the Standard plan and prefills new plans. The Standard plan's included count becomes `baseOccupancy` (was `maxOccupancy`). |
| D12 | The guest-site dialog does not silently lower a party: it shows the error and disables "Add" until the guest fixes it. Only a restored draft above the whole hotel's limit is clamped, with a notice. |

## Packages

```
P1: {
  kind: migration
  files: [src/lib/server/db/schema.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans]
  signatures:
    roomType:
      baseOccupancy  → .default(4)            (was 2)
      maxOccupancy   → .notNull().default(6)  (had no default)
      + maxAdults:   integer('max_adults')    nullable — null = no separate limit
      + maxChildren: integer('max_children')  nullable
      + check('room_type_caps_ck', (max_adults IS NULL OR max_adults BETWEEN 1 AND max_occupancy) AND (max_children IS NULL OR max_children BETWEEN 0 AND max_occupancy))
    ratePlan:
      includedOccupancy → .default(4)
    reservationNight (all integer, nullable; comment: "Null on nights booked before 0015. The *Cents of extras are per guest."):
      + baseCents 'base_cents' · extraAdults 'extra_adults' · extraAdultCents 'extra_adult_cents' · extraChildren 'extra_children' · extraChildCents 'extra_child_cents'
      + check('reservation_night_breakdown_ck',
          num_nonnulls(base_cents, extra_adults, extra_adult_cents, extra_children, extra_child_cents) IN (0, 5)
          AND (base_cents IS NULL OR (base_cents >= 0 AND extra_adults >= 0 AND extra_adult_cents >= 0 AND extra_children >= 0 AND extra_child_cents >= 0
               AND base_cents + extra_adults * extra_adult_cents + extra_children * extra_child_cents = rate_cents)))
    Defaults are literals here (drizzle-kit does not resolve $lib); comment points to OCCUPANCY_DEFAULTS.
    Hand-written SQL to append: none. No UPDATE of existing rows.
  data: room_type, rate_plan, reservation_night. ADD CHECK scans reservation_night once (all-NULL rows pass).
  security: none
  errors: 23514 already maps to 422 "A data constraint was violated"
  acceptance:
    - generated SQL holds only ADD COLUMN, SET DEFAULT, ADD CONSTRAINT; no UPDATE, no DROP of data
    - existing room_type / rate_plan values are unchanged after migrate
  tests: in P17
}

P2: {
  kind: domain-kernel
  files: [src/lib/shared/domain/occupancy.ts, src/lib/shared/domain/occupancy.test.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing]
  signatures:
    import type { Party } from './pricing'
    export const OCCUPANCY_DEFAULTS = { max: 6, included: 4 } as const
    export interface OccupancyLimits { maxOccupancy: number; maxAdults: number | null; maxChildren: number | null }
    export function occupancyProblem(limits: OccupancyLimits, party: Party): string | null
      # order: total, adults, children. Exact texts (singular forms handled):
      # 'At most 6 guests per room, adults and children together' · 'At most 2 adults per room' · 'At most 1 child per room' · maxChildren 0 → 'No children in this room'
    export function guestLimits(limits: OccupancyLimits, party: Party): { adults: number; children: number }
      # highest value each counter may have given the other one: adults = min(maxAdults ?? max, max − children), never < 1; children = min(maxChildren ?? max, max − adults), never < 0
    export function clampParty(limits: OccupancyLimits, party: Party): Party     # adults first (min 1), then children into what is left
    export function widestLimits(types: readonly OccupancyLimits[]): OccupancyLimits
      # largest maxOccupancy; cap = largest effective cap (maxAdults ?? maxOccupancy), null when it equals or exceeds the largest maxOccupancy; same for children; [] → { 6, null, null }
    export function limitText(limits: OccupancyLimits): string
      # 'Up to 6 guests per room, adults and children together.' + ' At most 2 adults.' / ' At most 1 child.' / ' No children.' when a cap is set
  security: pure, isomorphic, no $lib/server import
  errors: none thrown
  acceptance: the strings above verbatim; occupancyProblem(l, clampParty(l, p)) is null for every case tested
  tests: occupancy.test.ts — under, exactly at, one over the max (6 and 7 of 6); adults+children summed; each cap alone; cap 0 children; caps + total; clamp of 20/20; widest of mixed types, of [] and of null caps
}

P3: {
  kind: domain-kernel
  files: [src/lib/shared/domain/pricing.ts, src/lib/shared/domain/pricing.test.ts, src/lib/shared/domain/money.ts, src/lib/shared/domain/money.test.ts, src/lib/shared/domain/tax.ts, src/lib/shared/domain/tax.test.ts, src/lib/shared/domain/price-lines.ts, src/lib/shared/domain/price-lines.test.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing]
  signatures:
    # money.ts — flat and optional, so DB rows and old literals ({ date, rateCents }) still fit
    export interface NightRate { date; rateCents; baseCents?: Cents | null; extraAdults?: number | null; extraAdultCents?: Cents | null; extraChildren?: number | null; extraChildCents?: Cents | null }   # *Cents of extras: per guest
    quoteStay / depositCentsFor: signatures and results unchanged (nights passed through as they are)
    # pricing.ts
    export type ExtraTerms = Pick<PlanTerms, 'includedOccupancy' | 'extraAdultCents' | 'extraChildCents'>
    export interface ExtraCharge { extraAdults: number; extraAdultCents: number; extraChildren: number; extraChildCents: number }
    export function extraCharge(terms: ExtraTerms, party: Party): ExtraCharge                 # uses extraGuests; the ONLY place counts meet charges; also used by the UI
    export interface NightPrice extends ExtraCharge { baseCents: number; rateCents: number }
    export function planNight(dayRateCents, plan, day, party): NightPrice                       # baseCents = max(0, base); rateCents = base + extras
    export function planNightPrice(...): number                                                  # = planNight(...).rateCents, signature unchanged
    export function priceNights(...): ({ date: string } & NightPrice)[]
    # tax.ts
    TaxLine + inclusive?: true        # set only on lines of price-inclusive PERCENT rules; amounts unchanged
    sumTaxLines: merge key = name + inclusive
    # price-lines.ts
    export interface StayLine { kind: 'BASE' | 'ALL_GUESTS' | 'EXTRA_ADULTS' | 'EXTRA_CHILDREN'; guests: number; unitCents: number; nights: number; amountCents: number }
    export function stayLines(nights: readonly NightRate[]): StayLine[]
      # order as listed. BASE: nights with a breakdown, summed. ALL_GUESTS: nights with baseCents null/undefined, summed rateCents. Extras grouped by (count, unit); kept when the charge is 0. Σ amountCents = Σ rateCents.
    export function stayLineLabel(line: StayLine, money: (c: number) => string): string
      # 'Base rate, 3 nights' · 'Room rate, 1 night' · '1 additional adult × $25.00 × 3 nights' · '2 additional children × $10.00 × 1 night'
    export function extrasText(x: Partial<Record<keyof ExtraCharge, number | null>> | undefined, money): string
      # '' without extras · '1 additional adult (+$25.00 a night), 2 additional children (+$20.00 a night)' (count × unit) · unit 0 → '1 additional adult (no extra charge)'
    export function folioNightText(night: NightRate): string
      # '' without breakdown or extras · ' · base rate 95.00 + 1 additional adult × 25.00 + 2 additional children × 10.00' (toDecimalString)
  data: callers checked —
    planNightPrice: get-calendar, ari.server.ts, modify-reservation (number, unchanged) · priceNights: search-availability, createReservation (result only gains fields)
    applyTaxes/TaxLine: money.ts, folio.ts (maps fields explicitly, so the flag never reaches the DB), FolioLedger + receipt taxSummary (built from DB rows, no flag) → no impact
    NightRate: check-out selects { date, rateCents } → still valid
  security: pure
  errors: none
  acceptance:
    - all existing assertions in pricing / money / tax tests pass unedited
    - planNight: rateCents === baseCents + extraAdults × extraAdultCents + extraChildren × extraChildCents
    - with a 12% inclusive tax and rate 13_500: net 12_054, tax 1_446, total 13_500, Σ stayLines = 13_500
  tests:
    pricing.test.ts (included 4, $25 adult, $10 child, base 10_000): 3 adults → 10_000 · 4 adults → 10_000 · 5 adults → 12_500 · 6 adults → 15_000 · 4a+1c → 11_000 · 3a+2c → exactly 1 child, 11_000 · 5a+1c → 13_500 · charges 0 → counts kept, rate 10_000 · negative FIXED adjustment → baseCents 0
    price-lines.test.ts: every label above; two nights with different unit charges → two lines; mix of old and new nights → ALL_GUESTS + BASE; sums
    tax.test.ts: flag on inclusive lines only; same name inclusive + exclusive stays two lines
}

P4: {
  kind: domain-kernel
  files: [src/lib/server/domain/reservations.ts, src/lib/server/domain/folio.ts]
  depends_on: [P1, P2, P3]
  model: sonnet
  skills: [writing-and-executing-plans]
  signatures:
    createReservation: replace the maxOccupancy check by occupancyProblem(type, party) → throw invalid(`${type.name}: ${problem}`); same place (before any lock)
    createReservation: reservation_night insert = priced nights with all breakdown columns
    postRoomNights: description = `${roomLabel}Night of ${night.date}${folioNightText(night)}`
    No signature changes.
  data: lock order unchanged · still ONE ROOM item per night, unitPriceCents = night.rateCents, same taxes · `postedRoomDates`, `reverseItem`, transfer copy the description as is
    createReservation callers: create-reservation, create-booking, ingest-ota-webhook, sync-ical → all get the caps check; OTA/iCal over the limit stays rejected (as today), iCal books 1 adult
    postRoomNights callers: check-in, post-room-charges, run-night-audit → no change
  security: none new
  errors: VALIDATION '<Type>: At most 6 guests per room, adults and children together' (and the cap texts)
  acceptance:
    - over max or over a cap → 422, no reservation, no inventory consumed
    - stored nights add up to rate_cents (DB CHECK)
    - description without extras, or from a NULL breakdown, is exactly today's text
  tests: P17
}

P5: {
  kind: handler
  files: [src/lib/features/reservations/modify-reservation/handler.server.ts]
  depends_on: [P1, P2, P3]
  model: sonnet
  skills: [writing-and-executing-plans]
  signatures:
    if (typeChanged || partyChanged) → occupancyProblem(type, next) → throw invalid(`${type.name}: ${problem}`)
    price(date) → planNight(...); INSERT (added nights) and UPDATE (re-priced nights) write rateCents + all five breakdown columns
    Contract unchanged.
  data: reservation → inventory locks unchanged · kept nights that are not re-priced are not touched (NULL stays NULL)
  security: unchanged (`reservations.manage`, actor.propertyId)
  errors: as P4
  acceptance: D9; no write path leaves rate_cents and the breakdown out of step
  tests: P17
}

P6: {
  kind: handler
  files: [src/lib/features/booking-engine/search-availability/contract.ts, src/lib/features/booking-engine/search-availability/handler.server.ts, src/lib/features/booking-engine/get-calendar/handler.server.ts, src/lib/features/booking-engine/wizard.test.ts, src/lib/server/booking-calendar.integration.test.ts]
  depends_on: [P1, P2, P3]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing]
  signatures:
    AvailabilityOffer + maxAdults: number | null; maxChildren: number | null
    AvailabilityOffer.plan + includedOccupancy: number; extraAdultCents: number; extraChildCents: number
    search handler: problem = occupancyProblem(t, party); fits = !problem; message = problem (replaces 'Sleeps up to N'); reason stays 'OCCUPANCY' and stays first
    calendar handler: default adults = min(2, t.maxAdults ?? t.maxOccupancy, t.maxOccupancy); a type whose occupancyProblem(t, party) is set gives no candidates
    wizard.test.ts: only the `offer` fixture gains the new fields
    booking-calendar.integration.test.ts: the 'shows the nightly prices the search charges…' test uses 3 adults + 1 child in a type that sleeps 3 → set that type's maxOccupancy to 4; add: party over the limit → every day closed
  data: read-only
  security: public; limits and charges are already public prices. Input bounds (20) unchanged.
  errors: none new
  acceptance:
    - offer.quote.nights carry the breakdown
    - callers of AvailabilityOffer (wizard.ts, room-booking.svelte.ts, RateList, RoomCard, StaySummary, PickTotal, RemoveRoomDialog, NewReservationForm, checkout page) compile unchanged: fields are only added
  tests: the two files above
}

P7: {
  kind: handler
  files: [src/lib/features/booking-engine/get-hotel/contract.ts, src/lib/features/booking-engine/get-hotel/handler.server.ts, src/lib/features/booking-engine/get-confirmation/contract.ts, src/lib/features/booking-engine/get-confirmation/handler.server.ts]
  depends_on: [P1, P3]
  model: haiku
  skills: [writing-and-executing-plans]
  signatures:
    HotelView.roomTypes[] + maxAdults: number | null; maxChildren: number | null
    BookingConfirmationView.rooms[].nights: NightRate[]   # date, rateCents, and the five breakdown fields (null on old nights); never reservationId
  security: public; confirmation still needs code AND last name
  errors: none new
  acceptance: additive only; callers: book pages, BookingLookup, RoomCard, room.ts (Pick types) compile unchanged
  tests: P17
}

P8: {
  kind: handler
  files: [src/lib/features/setup/create-room-type/contract.ts, src/lib/features/setup/create-room-type/handler.server.ts, src/lib/features/setup/update-room-type/contract.ts, src/lib/features/setup/update-room-type/handler.server.ts, src/lib/features/setup/get-setup/contract.ts, src/lib/features/setup/get-setup/handler.server.ts]
  depends_on: [P1, P2]
  model: sonnet
  skills: [writing-and-executing-plans]
  signatures:
    CreateRoomType.input: baseOccupancy .default(OCCUPANCY_DEFAULTS.included) · maxOccupancy .default(OCCUPANCY_DEFAULTS.max) · maxAdults int 1–20 nullable default null · maxChildren int 0–20 nullable default null
      refine: max ≥ base 'Included guests cannot be more than the maximum' [baseOccupancy]; caps ≤ max 'A limit cannot be more than the maximum' [maxAdults] / [maxChildren]
    createRoomType: Standard plan includedOccupancy = input.baseOccupancy (charges stay 0, so the price is unchanged); fix the comment above it
    UpdateRoomType.input: { roomTypeId, description?, bedType?, sizeSqm?: number | null, occupancy?: { maxOccupancy: int 1–20, maxAdults: int 1–20 | null, maxChildren: int 0–20 | null } }
      same bounds as now for the text fields; occupancy has the caps refine; refine: at least one field besides roomTypeId, 'Nothing to change'
    updateRoomType: writes only what was sent. With occupancy: SELECT type FOR UPDATE (scoped) → 404; active plans of the type with includedOccupancy > max → conflict(`Lower the included guests of these rate plans first: ${name} (${n}), …`); set max, caps, baseOccupancy = min(current, max)
    SetupView.roomTypes[] + maxAdults, maxChildren
  data: room_type (row lock), rate_plan (read). No inventory lock, no reservation touched.
    UpdateRoomType callers: setup/rooms/+page.svelte, maintenance/seed-content.ts, hotel-page.integration.test.ts → all send the three text fields → still valid
    CreateRoomType callers: setup/rooms/+page.svelte only
  security: `setup.manage`; every read and write scoped by actor.propertyId
  errors: 422 contract refinements · 404 Room type · 409 plans above the new maximum
  acceptance: D10, D11; an occupancy-only update leaves description, bed type and size as they were, and the reverse
  tests: P18
}

P9: {
  kind: handler
  files: [src/lib/features/reservations/get-reservation/contract.ts, src/lib/features/reservations/get-reservation/handler.server.ts]
  depends_on: [P1, P3]
  model: haiku
  skills: [writing-and-executing-plans]
  signatures:
    reservation + nightRates: NightRate[]   # ordered by date; `nights: number` already exists and stays
    roomTypes[] + maxAdults, maxChildren; roomTypes[].plans[] + includedOccupancy, extraAdultCents, extraChildCents
  security: unchanged, scoped by the reservation already checked against actor.propertyId
  acceptance: additive; callers reservations/[id]/+page.ts, +page.svelte, receipt page compile unchanged
  tests: P17
}

P10: {
  kind: slice-ui
  files: [src/lib/shared/ui/PriceBreakdown.svelte]
  depends_on: [P3]
  model: haiku
  skills: [writing-and-executing-plans]
  signatures:
    props: { nights: NightRate[]; totalCents: number; taxes?: TaxLine[]; currency: string; rooms?: number = 1; showNights?: boolean = false; totalLabel?: string = 'Total, including taxes' }
    <dl>: stayLines(nights) → label + amount × rooms · then taxes: exclusive as '<name>' + amount; inclusive as '<name> (included)' in muted text · then the total (bold)
    taxes omitted (stored bookings): one line 'Taxes' = totalCents − Σ rateCents, hidden when 0
    rooms > 1: label of each stay line gets ' × N rooms'; every amount × rooms
    showNights: under 'Base rate' / 'Room rate', one muted row per date with baseCents ?? rateCents
  acceptance: Σ visible lines without '(included)' = total shown; tabular-nums; works at 320 px; no colour-only meaning; {#each} keyed by index
  tests: none (maths is in price-lines.test.ts)
}

P11: {
  kind: slice-ui
  files: [src/lib/features/booking-engine/ui/GuestPicker.svelte, src/lib/features/booking-engine/ui/StayBar.svelte, src/lib/features/booking-engine/ui/BookingOverlay.svelte, src/lib/features/booking-engine/room-booking.svelte.ts, src/routes/book/[property]/+page.svelte, src/routes/book/[property]/rooms/+page.svelte, src/routes/book/[property]/rooms/[room]/+page.svelte]
  depends_on: [P2, P3, P6, P7]
  model: sonnet
  skills: [writing-and-executing-plans]
  signatures:
    GuestPicker + limits: OccupancyLimits
      counters' max from guestLimits(limits, { adults, children }); '+' does nothing at or above max, '−' always works down to min
      limitText(limits) inside the open panel (keep 'Adults and children are per room.')
      occupancyProblem → role="alert" text under the trigger, visible with the panel closed; readable on the dark bar
    createRoomBooking args + roomTypes: HotelView['roomTypes'] (each page passes data.hotel.roomTypes); returns `limits` = widestLimits(roomTypes)
      on load, before `stay` is created: party over `limits` → clampParty + draft.notice = `Guest numbers were lowered to what our rooms allow.`
      droppedNotice: `${n} room(s) do not fit these dates or guest numbers and were removed.`
    StayBar + limits, passed to GuestPicker; 'Check availability' disabled while there is a problem
    BookingOverlay: GuestPicker limits = booking.picking (an offer fits OccupancyLimits)
      under it: 'N guest(s) included in this rate.' + extrasText(extraCharge(picking.plan, { adults, children }), money), shown before dates are picked; rooms > 1 → add 'per room'
      calendar party = clampParty(picking, party); PickTotal only without a problem; submit button also disabled with a problem
  security: UI only; the server still decides
  errors: picker alert; existing pickError / pickProblem unchanged
  acceptance:
    - total 6: at 4 adults + 2 children both '+' are off; at 5 + 1 too
    - party 5 from the stay bar opened on a room that sleeps 2: alert shown, Add disabled, reducing to 2 enables it
    - extra count and charge are on screen before 'Add room'
  tests: P2 covers the rules; manual checks under Verification
}

P12: {
  kind: slice-ui
  files: [src/lib/features/booking-engine/ui/PickTotal.svelte, src/lib/features/booking-engine/ui/RateList.svelte, src/lib/features/booking-engine/ui/StaySummary.svelte]
  depends_on: [P3, P6, P10]
  model: haiku
  skills: [writing-and-executing-plans]
  signatures:
    PickTotal: <dl> → <PriceBreakdown nights taxes totalCents rooms currency/>; the rest (debounce, messages) unchanged; props unchanged
    RateList: visible line 'Price includes ' + extrasText(o.quote.nights[0], money) when not ''; 'Price details' → <PriceBreakdown showNights …/>
    StaySummary: per room a visible extrasText line under the plan name; 'Price details' → <PriceBreakdown showNights …/> per room (room name kept when several); props unchanged
  acceptance: no component computes a price; each shown list adds up to quote.totalCents, also with an inclusive tax
  tests: none
}

P13: {
  kind: slice-ui
  files: [src/lib/features/booking-engine/wizard.ts, src/routes/book/[property]/checkout/+page.svelte, src/routes/book/[property]/done/+page.svelte, src/lib/features/booking-engine/ui/BookingPaymentView.svelte, src/lib/features/booking-engine/ui/BookingLookup.svelte]
  depends_on: [P3, P7, P10]
  model: sonnet
  skills: [writing-and-executing-plans]
  signatures:
    DoneRecord.rooms[] + nights?: NightRate[]     # optional: records saved by an older version lack it
    checkout: saveDone rooms + nights: o.quote.nights; dropped-rooms notice → `${n} room(s) do not fit these dates or guest numbers and were removed. Choose other dates or another room.`
    BookingPaymentView rooms[] + nights?: NightRate[] → <PriceBreakdown nights totalCents={room.totalCents}/> under the room when present
    done page and BookingLookup pass nights; BookingLookup's own list shows <PriceBreakdown/> per room
  acceptance: old DoneRecord without nights renders as today; an old booking shows 'Room rate' + 'Taxes' + total
  tests: none
}

P14: {
  kind: slice-ui
  files: [src/lib/features/reservations/create-reservation/NewReservationForm.svelte, src/lib/features/reservations/modify-reservation/ModifyReservationForm.svelte, src/routes/(app)/reservations/[id]/+page.svelte]
  depends_on: [P2, P3, P6, P9, P10]
  model: sonnet
  skills: [writing-and-executing-plans]
  signatures:
    NewReservationForm:
      replace the $effect search by onMount(() => void search()) — always runs, so the limits are known
      limits = widestLimits(offers.offers) of the last successful search, kept when offers are cleared; inputs' max from guestLimits; limitText + occupancyProblem (role="alert") under the inputs; 'Check availability' disabled with a problem
      editing dates or guests clears `offers` and `offerKey`: a price on screen always belongs to the party entered
      card: 'sleeps N' + extrasText line; before 'Create reservation': <PriceBreakdown/> replaces the subtotal + tax text
    ModifyReservationForm:
      type = chosen room type; inputs' max from guestLimits(type, form) but never below the booking's own numbers; limitText
      occupancyProblem shown and submit disabled only when party or room type differs from the booking (mirrors D9)
      extrasText(extraCharge(chosen plan, form), money) as 'Additional guests at today's charges: …' when party, type, plan or the re-price tick would re-price
    reservations/[id]: in the first card, full-width 'Price' block: <PriceBreakdown nights={r.nightRates} totalCents={r.quotedTotalCents}/>; keep 'Quoted total'
  security: UI only
  acceptance: an over-limit old booking can still change its departure date from this form; page fits 1263 px
  tests: none
}

P15: {
  kind: slice-ui
  files: [src/routes/(app)/setup/rooms/+page.svelte, src/lib/features/setup/upsert-rate-plan/RatePlansEditor.svelte]
  depends_on: [P2, P8]
  model: sonnet
  skills: [writing-and-executing-plans]
  signatures:
    Add room type form: 'Included guests' (default 4, max = maximum), 'Maximum guests' (default 6), optional 'Max adults' / 'Max children' (empty = no separate limit); defaults from OCCUPANCY_DEFAULTS, also after a save; drop the silent Math.min on baseOccupancy
    Card: 'Sleeps up to N' + caps (limitText); new form 'Guest limits' → UpdateRoomType { roomTypeId, occupancy }, own action state, ErrorNote and 'Saved' like the content form; note 'Applies to new bookings and to changes of guests or room type.'
    RatePlansEditor: 'Edit' on every plan, default included, opens the same form prefilled; saves with `id` and keeps description, isDefault, active; button 'Save plan' / 'Cancel'; pct = adjustmentValue / 100 for PERCENT, fixed for FIXED
      labels: 'Included guests', 'Additional adult, per night', 'Additional child, per night'; note 'Existing bookings keep their price.'
      prefill of a new plan stays roomType.baseOccupancy
    No UpsertRatePlan contract change.
  errors: 409 from P8 (names the plans) and 422 from upsertRatePlan via <ErrorNote>
  acceptance: an existing plan's included guests and both charges can be changed without adding a plan; lowering the max below them shows the 409 text
  tests: none
}

P16: {
  kind: handler
  files: [src/lib/server/notifications/booking-mail.ts]
  depends_on: [P1, P3]
  model: haiku
  skills: [writing-and-executing-plans]
  signatures:
    loadBooking: also load reservation_night rows of its rooms (one query, by reservation ids, ordered by date)
    summary(): a room with additional guests gets its stayLines below it, '  ' + `${stayLineLabel(l, money)}: ${money(l.amountCents)}`, then '  Taxes: …' when totalCents − Σ rateCents ≠ 0
  security: server data only, no guest-typed values, nothing logged
  acceptance: mails of bookings without additional guests are byte-identical (existing exact-text tests pass unedited)
  tests: P18
}

P17: {
  kind: test
  files: [src/lib/server/occupancy.integration.test.ts]
  depends_on: [P4, P5, P6, P7, P9]
  model: sonnet
  skills: [vitest-testing, slice-integration-testing]
  setup: makeProperty (10% tax, base 10_000) then set the type to max 6 and add a default plan included 4, 2_500 / 1_000. No testkit change.
  tests (one night, exact cents, total incl. 10%; through CreateBooking unless named):
    - 3 adults 11_000 · 4 adults 11_000 · 5 adults 13_750 · 6 adults 16_500 · 4a+1c 12_100 · 3a+2c 12_100 (1 additional child) · 5a+1c 14_850
    - each: search total = booked total = Σ (stored base + extras) + tax; stored columns checked
    - 7 guests (7a, and 5a+2c): CreateBooking, CreateReservation and ModifyReservation → VALIDATION, nothing written, sold_count unchanged; search → bookable false, 'OCCUPANCY', the exact message
    - caps: maxAdults 2 rejects 3a though total ≤ 6; maxChildren 0 rejects 1 child; maxAdults 2 + maxChildren 2 takes 2a+2c
    - one room over the limit in a two-room booking → neither is created
    - inclusive 12% tax, 5a+1c: total 13_500, lines add up
    - modify 4 → 5 adults re-prices and rewrites the breakdown; modify to another type checks that type
    - existing bookings: a row with NULL breakdown + max lowered below its party → departure +1 passes, old night untouched (NULL, same rate), new night has a breakdown; same booking with a party still over → VALIDATION; changing plan charges leaves stored nights and quoted total alone
    - confirmation and reservation detail return the breakdown, NULL on old nights
    - check-in + night audit: one ROOM item per night, unit = all-in rate, description ends ' · base rate 100.00 + 1 additional adult × 25.00'; old night keeps 'Night of <date>'; folio charges = quoted total
    - OTA event over the limit → VALIDATION, no reservation (today's behaviour)
    - DB: an UPDATE of rate_cents alone on a night with a breakdown is refused (check constraint)
  acceptance: every line above is an assertion
}

P18: {
  kind: test
  files: [src/lib/server/occupancy-setup.integration.test.ts, src/lib/server/booking-notifications.integration.test.ts]
  depends_on: [P8, P16]
  model: sonnet
  skills: [vitest-testing, slice-integration-testing]
  tests:
    - CreateRoomType with name + rate only → max 6, included 4, caps null; Standard plan included 4, charges 0
    - base > max and cap > max → VALIDATION
    - UpdateRoomType occupancy only: content untouched; content only: limits untouched; empty → VALIDATION
    - max below an active plan's included → CONFLICT naming it; after lowering the plan it passes; an inactive plan does not block, re-enabling it does (upsertRatePlan)
    - base_occupancy follows a lowered max; raising max keeps plans as they are
    - another property's room type → NOT_FOUND; a role without `setup.manage` → FORBIDDEN
    - mail: one added case with an additional adult shows the lines and they add up; existing cases unedited
}
```

## Waves

| Wave | Packages | Then (orchestrator) |
| --- | --- | --- |
| 1 | P1 · P2 · P3 | `drizzle-kit generate --name=occupancy_breakdown` → check it is `0015`; migrate the test DB; typecheck |
| 2 | P4 · P5 · P6 · P7 · P8 · P9 · P10 · P16 | typecheck + existing suite |
| 3 | P11 · P12 · P13 · P14 · P15 · P17 · P18 | full verification |

P2 imports the type `Party` from `pricing.ts` (exists today; P3 keeps it).

**Hot files:** `schema.ts` → P1 · `server/domain/reservations.ts`, `server/domain/folio.ts` → P4 · `shared/domain/{pricing,money,tax}.ts` → P3. Untouched: `enums.ts`, `cqrs/*`, `audit/record.ts`, `audit-labels.ts`, `(app)/+layout.svelte`, `testkit.ts`, `seed.ts`, `package.json`, `docker-compose.yml`, `ari.server.ts`, `upsert-rate-plan/{contract,handler.server}.ts`, `receipt/+page.svelte` (shows the item description).

## Questions

None blocking.

## Assumptions

- **Room move (in-house) is not limited.** It changes no guest count and is often an emergency. Today it has no check either. If wanted: the same `occupancyProblem` check in `move-room/handler.server.ts` when the type changes.
- **OTA / iCal over the limit stays rejected.** The "sale already happened" rule covers inventory only. New caps can make the webhook refuse more OTA bookings; caps are opt-in.
- ARI still sends the price at the included occupancy; a lowered included count changes what is pushed at the next push.
- Contract input bounds (20) stay as an outer guard; the room type decides.
- Front desk creation still sends no `expectedTotalCents`; clearing stale offers (P14) is enough for this scope.
- Demo seed values unchanged. `seed-demo` books 2 adults; with a cap of 1 adult that room is skipped with its message.
- Deferred, not part of this task: after an in-house move to another room type the booking keeps the old type's rate plan, and a later modify answers "Rate plan is not available for this room type".

## Deps

None.

## Risks

- **CHECK on `reservation_night`:** any code or script that updates `rate_cents` alone will now fail. Only `modify-reservation` updates it today (P5).
- **Tax display:** with inclusive taxes the first line of the dialog changes from net to gross. Totals do not change.
- **Deploy order:** old app code on the new schema works (columns nullable); new code needs 0015 first. The `migrate` container already runs before `app`.
- Modify writes re-priced nights that are already posted to the folio (today's behaviour); D7 keeps the invoice right.

## Verification (orchestrator)

```sh
# the local DB password differs from PROJECT_CONTEXT §6: use a throwaway postgres:17-alpine on svelte-app_default and point TEST_DATABASE_URL at it
npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human
DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run
docker compose up -d --build
```

- SQL before and after the migration: `SELECT name, base_occupancy, max_occupancy FROM room_type` and `SELECT code, included_occupancy, extra_adult_cents, extra_child_cents FROM rate_plan` → identical.
- Guest site, Family Suite (sleeps 5, 4 included): 5 guests → additional line in dialog, checkout, done page and lookup, same total everywhere; '+' off at 5. Classic Double opened with 3 guests → alert, Add disabled.
- Setup → Rooms at 1263 px: guest limits form, plan edit, 409 text. Reservation page at 1263 px: Price block; receipt print view with an extra adult; an old booking shows 'Room rate'.
- Screens at 390 px: guest picker panel and the dialog.
- Docs (orchestrator): ARCHITECTURE decision "Occupancy limits and nightly price breakdown" (D5–D9); PROJECT_CONTEXT §3 (`occupancy`, `price-lines`, `PriceBreakdown`) and §5 (breakdown adds up to `rate_cents`); vault log + `pending-deploys.md` (`0015_occupancy_breakdown`).


## Design review amendments (override the text above where they differ)

- **A1 (P8, P18):** P8 also owns `src/lib/features/setup/upsert-rate-plan/handler.server.ts` (no longer "Untouched"). It reads the room type with `.for('share')`; `updateRoomType` uses `.for('no key update')` instead of FOR UPDATE. P18: run a plan save and a max decrease concurrently; no active plan may end above the max.
- **A2 (P5, P17):** P5 also owns `src/lib/features/reservations/move-room/handler.server.ts`. When the room type changes, load the target type scoped by propertyId and throw `invalid(`${type.name}: ${problem}`)` on `occupancyProblem(type, { adults: res.adults, children: res.children })` before `moveInventory`. Moves within the same type are not checked. P17: a move into a too small type is VALIDATION and changes nothing; a same-type move of an over-limit booking passes.
- **A3 (P14):** NewReservationForm has no limit text, no occupancy problem and input max 20 until a search has succeeded.
- **A4 (assumption):** My bookings and the reservations CSV stay total-only. Their totals already include the charges.
- **A5 (P1, P17):** P1 tests: none (orchestrator compares the values before and after migrate). P17 also asserts the get-hotel caps and the get-reservation type limits and plan terms.
- **A6 (P4, P5, P14, P17): correct the bill of in-house guests.** USER DECISION: when a change re-prices nights that are already charged, the app voids each affected night and posts it again at the new price in the same transaction. Removing a guest lowers the bill the same way. Settled folios are never changed.
  - **P4, `server/domain/folio.ts`:** add
    `liveRoomItems(tx, reservationId): Promise<FolioItemRow[]>` (non-reversed ROOM items with a service date, all folios; `postedRoomDates` is built on it) and
    `correctRoomNights(tx, { reservation: ReservationRow (already carrying the NEW party), folios: readonly FolioRow[], dates: readonly IsoDate[], taxRules, staffUserId }): Promise<number>`.
    For each live item of `dates`: compute the new item from reservation_night and applyTaxes with the new guest count; if unit price, net, tax and total are all equal, skip; otherwise `reverseItem(…, 'Guests or rate changed', …)` and `appendItem` on the SAME folio the live item is on (it may have been transferred to a split folio). Share the item-building code with `postRoomNights`. Caller holds reservation and folio locks.
  - **P5, modify-reservation:** for CHECKED_IN bookings take `lockReservationFolios` after the reservation lock and BEFORE `lockAssignableUnit` / `moveInventory` (lock order §5). Nights whose live item is on a folio that is not OPEN are left out of re-pricing completely (night rate, breakdown and item stay).
    In-house party change WITHOUT `repriceExisting`: a kept night keeps its booked base rate; only the extras are recomputed with the plan's current terms, so a later day-rate change never alters nights on the bill. Base = stored `base_cents`; for a NULL breakdown, base = max(0, rate_cents − extras of the OLD party under the plan's current terms). Put this pure step in the handler file. CONFIRMED bookings and `repriceExisting` keep today's behaviour (re-price at the current rate).
    After the nights and reservation are written, call `correctRoomNights` for the re-priced kept nights.
  - **P14:** ModifyReservationForm shows for an in-house booking, when party or the re-price tick would re-price: 'Nights already on the bill are voided and posted again at the new price.'
  - **P17:** UPFRONT, 3 nights, 4 → 5 adults: 3 voids + 3 new items, live charges = quoted total, folio totals right; back to 4 → bill back to the original; NIGHTLY with one night posted → only that one corrected, the audit posts the rest at the new price; day rate changed after booking → base kept, only the extra added; item transferred to a split folio is corrected there; settled folio untouched (rate and item); same-amount change (charge 0, no per-person tax) posts nothing; per-person tax change is corrected even with charge 0; date-only change posts nothing; NULL-breakdown night corrected.
