# Handover — sellable room count has one owner (closed rooms stay subtracted)

## Questions (ask once; the plan below assumes the recommendation)

- **Q1 What does the manager's number mean while a room is closed?** "Still subtracted" can be read two ways. Value shown = stored count, on that date → after reopening. 5 units, 1 closed unless stated.

  | Steps | (a) n − closed | (b) min(n, units − closed) |
  | --- | --- | --- |
  | Reported bug: 2 units, close 1, set 2, reopen | 1 → 2 | 1 → 2 |
  | Close 1, set 5, reopen | 4 → 5 | 4 → 5 |
  | Close 1, set 2 (hold rooms back), reopen | **1** → 2 | 2 → **3** |
  | Close 1, grid shows 4, save 4 again, reopen | **3** → 4 | 4 → 5 |
  | Set 2, then close 1, reopen (as today, both) | 1 → 2 | 1 → 2 |
  | Close 1, set 0, reopen | 0 → 1 | 0 → 1 |

  **Recommend (b).** The grid (`remaining/allotment`), the day editor ("Y available") and the field "Available units" all show the number after closures, so the typed number must mean the same thing; under (a), saving what you see removes a room each time.
  Rule under (b): "the count is what you can sell now; closing a room takes one off, reopening puts one back; it can never exceed the open rooms". Cost: a hold-back typed during a closure gains 1 on reopen. If it must stay at 2, we need a new column for the manager's number (migration + backfill, not planned).
  `docs/ARCHITECTURE.md:57-68` (available = sellable allotment, remaining = available − sold) holds under both; it says nothing about closures.
- **Q2 Also cap on dates with no closure?** Today a manager can set 8 for 3 physical rooms (deliberate overbooking; `pms.integration.test.ts:147` does it). (b) as `min(n, units − closed)` ends that. **Recommend cap everywhere:** direct sales must not exceed real rooms; OTA overbooking is still allowed and flagged. "No" = cap only where closed > 0 (one condition in `writeAvailable`, `AND closed > 0` in the cleanup SQL, test case 5 expects 8).
- **Q3 Clean up rows that are already inflated?** **Recommend yes:** one-off migration lowers rows from yesterday onward to `units − closed`. The orchestrator first runs the preview SELECT and shows the rows, including any already sold above the open rooms (front desk must act on those; nothing is cancelled). "No" = a row is corrected only when next written.

## Deps (approval required)

None.

## Header

- **Scope:** user request 2026-12-26 ("proceed"). No PR item. Previous content of this file (idempotency plan, done in 52a4ece) is replaced.
- **Migrations planned:** `0013_clamp_sellable` (custom, data only, no schema change) — depends on Q3.
- **Routes / pages / nav:** none. **Audit labels:** none. **PII_KEYS:** none. **Permissions:** unchanged.
- **Contract change:** ack of `inventory.setDaily` and `inventory.bulkUpdate` gains `capped: number`.
- **Skills used:** writing-and-executing-plans; brainstorming protocol (read).
- **Security-sensitive:** none (tenant scoping of existing handlers unchanged).

## Writers of `available_count` (checked: src, scripts, drizzle)

| Writer | Now | Plan |
| --- | --- | --- |
| `server/domain/inventory.ts:42-45` lazy create | `units` | unchanged (a closure materialises its rows before it is inserted and rows are never deleted, so a missing row has no closure) |
| `reservations/block-room/handler.server.ts:37-44` | −1 | `writeAvailable` |
| `reservations/unblock-room/handler.server.ts:20-23` | +1 | `writeAvailable` |
| `setup/create-room-unit/handler.server.ts:22-25` | +1, unlocked order | `lockInventoryFrom` + `writeAvailable` |
| `features/inventory/apply-patch.server.ts:29` | `n` (the bug) | `writeAvailable` |
| `maintenance/reset-operational-data.ts:103` | writer by omission: deletes `room_block`, leaves counts subtracted | `releaseClosures` before delete |

No room-unit delete or type change exists. Seeds, demo seed, imports, iCal/OTA do not write the column. Housekeeping `OUT_OF_ORDER` does not touch it.

## Design (binding)

- Invariant: `available_count <= rooms of the type − rooms closed that night`, enforced by the single writer `writeAvailable`.
- Block −1 / unblock +1 stay relative, so close then reopen is an identity on healthy rows.
- **Sold rooms:** set below `sold_count` stays 409 (checked on the typed `n`). A closure that would leave fewer than sold stays 409. If a date is already OTA-overbooked past the open rooms, a set stores the open rooms (below sold, remaining 0); no reservation is touched.
- **Never silent:** ack `capped` = number of dates stored below the typed `n`; UI says so. Not a 409, so one closed day does not fail a month-long bulk update.
- **Bulk / partial ranges:** cap is per date. A closure `[start, end)` affects only its nights; days-of-week filter unchanged.
- **Concurrency / lock order:** `room_unit` or `room_block` row → inventory rows by date (unchanged). Closures are read in a separate statement **after** the inventory lock, so the previous holder's commit is visible. Every closure change takes the same row locks first.

## Packages

```
P1: {
  kind: domain-kernel
  files: [src/lib/server/domain/inventory.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export async function openRooms(db: Executor, roomTypeId: string, dates: readonly IsoDate[]): Promise<Map<IsoDate, number>>
      # unitCounts − count of room_block (join room_unit on the type) covering each date, half-open; floor 0
    export async function writeAvailable(tx: Tx, roomTypeId: string, rows: readonly InventoryRow[], want: (row: InventoryRow) => number): Promise<number>
      # the only UPDATE of available_count; rows locked in this tx; stores min(want(row), openRooms(date)); sets updatedAt;
      # group ids by new value (no per-row query); returns the count of rows stored below want
    export async function lockInventoryFrom(tx: Tx, roomTypeId: string, from: IsoDate): Promise<InventoryRow[]>
      # existing rows date >= from, ORDER BY date, FOR UPDATE; creates nothing
    export async function releaseClosures(tx: Tx, propertyId: string): Promise<void>
      # one UPDATE: each row covered by the property's room_block rows gets LEAST(available_count + covering blocks, units of the type)
  data: room_inventory_daily, room_block (read), room_unit (read)
  acceptance: typecheck; existing exports and their behaviour unchanged; header comment states the invariant
  tests: P6
}

P2: {
  kind: handler                  # manager set / bulk
  files: [
    src/lib/features/inventory/apply-patch.server.ts,
    src/lib/features/inventory/set-daily-inventory/contract.ts, src/lib/features/inventory/set-daily-inventory/handler.server.ts,
    src/lib/features/inventory/bulk-update-inventory/contract.ts, src/lib/features/inventory/bulk-update-inventory/handler.server.ts
  ]
  depends_on: [P1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    applyInventoryPatch(...same args): Promise<{ updated: number; capped: number }>     # empty dates → {0, 0}
    SetDailyInventory ack: { updated: number; capped: number }
    BulkUpdateInventory ack: { updated: number; dates: string[]; capped: number }
  data: keep the below-sold check; drop availableCount from the generic `set`; then, only if patch.availableCount !== undefined,
        capped = writeAvailable(tx, roomTypeId, rows, () => patch.availableCount!)
  errors: unchanged: conflict(`Availability cannot be set below rooms already sold (${below.length} date(s))`)
  acceptance: typecheck; rate / minLos / isClosed-only patches never change available_count
  tests: P6
}

P3: {
  kind: handler                  # physical-room changes
  files: [
    src/lib/features/reservations/block-room/handler.server.ts,
    src/lib/features/reservations/unblock-room/handler.server.ts,
    src/lib/features/setup/create-room-unit/handler.server.ts
  ]
  depends_on: [P1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    block:   rows = lockInventory → open = openRooms(...) (before the insert)
             → 409 if Math.min(r.availableCount, open.get(r.date)!) - 1 < r.soldCount     # with Q2 "no": keep today's formula
             → insert room_block → writeAvailable(..., r => r.availableCount - 1)
    unblock: rows = lockInventory → delete room_block → writeAvailable(..., r => r.availableCount + 1)
    create:  insert room_unit → rows = lockInventoryFrom(type, today) → writeAvailable(..., r => r.availableCount + 1)
  errors: unchanged: conflict('Closing this room would oversell the room type', { dates })
  acceptance: typecheck; no direct availableCount update left in these files; insert/delete order as above (openRooms must see it)
  tests: P6
}

P4: {
  kind: ops
  files: [src/lib/server/maintenance/reset-operational-data.ts]
  depends_on: [P1]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures: inside the reset tx, after LOCK TABLE and before the SCOPES delete loop: await releaseClosures(tx, propertyId)
  data: room_inventory_daily is already in LOCKED_TABLES; ResetCounts and dry run unchanged
  acceptance: typecheck; node22 'npm run build:tools' succeeds
  tests: P6
}

P5: {
  kind: slice-ui
  files: [
    src/lib/features/inventory/set-daily-inventory/DayEditor.svelte,
    src/lib/features/inventory/bulk-update-inventory/BulkUpdateForm.svelte
  ]
  depends_on: [P2]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    BulkUpdateForm: capped > 0 → append ` ${r.capped} limited to the rooms open on those days.` to "Updated N date(s)."
    DayEditor: capped > 0 → do not call onDone(); show "Saved, limited to the rooms open that day." else close as today
  acceptance: typecheck; no layout change
  tests: manual
}

P6: {
  kind: test
  files: [src/lib/server/sellable-count.integration.test.ts, src/lib/server/reset-operational-data.integration.test.ts]
  depends_on: [P2, P3, P4]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:   # through executeCommand + makeProperty; assert exact available_count per date
    1 2 units: block 1, set 2 → 1, capped 1; unblock → 2        (the reported bug)
    2 5 units: block, set 2 → 2, capped 0; unblock → 3
    3 5 units: set 2, block → 1; unblock → 2
    4 5 units: block, set 4 → 4; unblock → 5
    5 2 units, no closure: set 8 → 2, capped 1                  (Q2)
    6 bulk 5 days over a closure on nights 2-3 (endDate = night 4), set 5 on 5 units → [5,4,4,5,5], updated 5, capped 2
    7 2 units, 2 sold: block → CONFLICT, set 1 → CONFLICT, nothing changed, no room_block row
    8 legacy row (direct update: 2 units, one closed, available 3): unblock → 2; block with available 3, sold 2 → CONFLICT
    9 2 units, block, createRoomUnit → 2; unblock → 3
    10 races (Promise.all): set 5 + block → 4; closed 1, set 5 + unblock → 5; two blocks on different units → 3
    reset test: available_count on A's closed dates is +1 after reset, all other rows equal (lines 389-394);
      configFingerprint (line 155) also ignores available_count for room_inventory_daily, covered by the assertion above
  acceptance: both files pass; pms and access integration tests pass unmodified
}
```

## Waves

| Wave | Packages | Orchestrator steps |
| --- | --- | --- |
| 1 | P1 | — |
| 2 | P2, P3, P4 | — |
| 3 | P5, P6 | after: migration 0013, full suite, docker |

**Hot-files:** `server/domain/inventory.ts` P1 only. No other hot file (schema.ts, enums.ts, cqrs/*, audit, audit-labels, testkit, seed, package.json untouched).

## Backward compatibility

- Ack field added. Callers: `DayEditor.svelte`, `BulkUpdateForm.svelte` (P5); `pms.integration.test.ts` reads `updated` only; `access.integration.test.ts` checks outcome only. Routes unchanged.
- `applyInventoryPatch` return type: callers are the two handlers in P2.
- New kernel exports only; `lockInventory`, `readInventory`, `consumeInventory`, `releaseInventory` unchanged.

## Migration 0013 (orchestrator, Q3)

`node22 'npx drizzle-kit generate --custom --name=clamp_sellable'`, then fill the file with:

```sql
UPDATE room_inventory_daily d SET available_count = o.open, updated_at = now()
FROM (
  SELECT i.id, GREATEST(
    (SELECT count(*) FROM room_unit u WHERE u.room_type_id = i.room_type_id)
    - (SELECT count(*) FROM room_block b JOIN room_unit u ON u.id = b.room_unit_id
       WHERE u.room_type_id = i.room_type_id AND b.start_date <= i.date AND b.end_date > i.date), 0)::int AS open
  FROM room_inventory_daily i WHERE i.date >= CURRENT_DATE - 1
) o
WHERE d.id = o.id AND d.available_count > o.open;
```

Preview before applying: same subquery, `SELECT room_type_id, date, available_count, open, sold_count ... WHERE available_count > open` (add `i.room_type_id, i.date` to the subquery).
Not repaired: an inflated count that is still at or below `units − closed` cannot be told apart from a real setting. No ARI is pushed by the migration (no real OTA connected, PR-06); a later bulk update pushes it.

## Assumptions / not changed

- Closing a room on a date stored as 0 is still refused ("would oversell") even with nothing sold.
- Set and block ignore active guest holds (as today).
- A daily row created at the same moment a room is added can be 1 short (safe direction).
- Past-date rows are not rewritten.

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'
docker compose up -d --build
```

Manual, `http://localhost:8088`: close a room on the tape chart, set that day to the full unit count in Rates & inventory (message shows, cell is units − 1), reopen (cell equals units).

Close-out (orchestrator): add to `docs/ARCHITECTURE.md` under "Inventory column semantics": "CONSEQUENCE (2026-12-26): available_count never exceeds open rooms (units − maintenance closures); only `writeAvailable` in domain/inventory.ts changes it." Same line in PROJECT_CONTEXT §5; `pending-deploys.md` (0013); log.
