# Handover — staff-side idempotency (no double posting on retry)

## Questions (ask once; recommendations are what is planned)

- **Q1 Scope.** Besides the four listed (payments, refunds, POS charges, front-desk reservations), four more staff commands repeat on retry: open split folio, new tax rule (duplicate rule = **tax charged twice** on later postings), photo upload, photo move. **Recommend cover all eight** (one line each in P4). "No" drops those lines from P4 and their cases from P6.
- **Q2 Page reload.** The retry key lives in the browser tab's memory. After a full reload, closed tab or another device, pressing again is a new action. **Recommend accept:** a reload shows the real ledger first. "No" = keys in sessionStorage (small change to P2).

## Deps (approval required)

None. No new npm packages or images.

## Header

- **Scope:** user request 2026-12-26; Obsidian `pending-idempotency.md`; "option B" from `handover-holds.md`, narrowed to opt-in per contract. Related PR-12 only by mention; **no PR item is closed**. Previous plan: `handover-guest-accounts.md`.
- **Baseline:** working tree as it is. It holds an unrelated uncommitted refactor (`booking-engine/session.svelte.ts`, `session.test.ts`, three `/book` pages): do not edit those files, never restore from HEAD.
- **Migration:** `0012_idempotency_key` (no hand-written SQL).
- **New routes / pages / nav / contracts:** none. **Audit labels:** none. **PII_KEYS:** none. Access test unchanged.
- **Skills used:** writing-and-executing-plans.
- **Security-sensitive:** P3 (replay of stored results, tenant/actor scoping).

## Staff commands: safe to retry today?

Paths relative to `src/lib/features/` unless noted. "handler" = `handler.server.ts`.

### NOT safe (get a key)

| Command | What a retry does | Evidence |
| --- | --- | --- |
| `folio.recordPayment` | Partial payment posts twice. Full-balance retry is refused with a misleading "exceeds the balance" | `folio/record-payment/handler:11,15` |
| `folio.refundPayment` | Partial refund posts twice while refundable remains | `folio/refund-payment/handler:10-12` |
| `folio.postCharge` | Second charge. No guard | `folio/post-charge/handler:40` |
| `reservations.create` | Second reservation, second room consumed (with a chosen room the exclusion constraint blocks it) | `src/lib/server/domain/reservations.ts:128,145` |
| `folio.openSplit` | Second split folio (up to 5) | `folio/open-split-folio/handler:13,15` |
| `setup.upsertTaxRule` (create) | Duplicate tax rule; no unique index | `setup/upsert-tax-rule/handler:19-22`; `drizzle/0003…sql:87` |
| `setup.uploadPhoto` | Duplicate photo | `setup/upload-photo/handler:33-36` |
| `setup.updatePhoto` (`move`) | Relative move applied twice | `setup/update-photo/handler:24-29` |

### Already safe (no change)

| Command | Why | Evidence |
| --- | --- | --- |
| `folio.voidItem`, `folio.transferItem` | Already-reversed check under folio lock + unique index | `server/domain/folio.ts:127-128`; `schema.ts:451` |
| `folio.voidPayment` | Sibling check under folio lock + unique index | `folio/void-payment/handler:11`; `schema.ts:478` |
| `folio.postRoomCharges`, `folio.nightAudit` | Posted nights skipped | `server/domain/folio.ts:174,187`; `server/pms.integration.test.ts:213` |
| `folio.updateBilling` | Sets values | `folio/update-folio-billing/handler:11-14` |
| `frontDesk.checkIn` / `checkOut` | Status check under reservation lock; checkout payments share that tx | `front-desk/check-in/handler:22`; `check-out/handler:52` |
| `reservations.cancel` / `markNoShow` | Status check | `server/domain/reservations.ts:187,195` |
| `reservations.modify` | Absolute target values | `reservations/modify-reservation/handler:28-34` |
| `reservations.moveRoom` | "Guest is already in that room" | `reservations/move-room/handler:21` |
| `reservations.assignRoom` | Sets value | `reservations/assign-room/handler:13` |
| `reservations.blockRoom` / `unblockRoom` | Overlap check under unit lock / row locked then deleted | `block-room/handler:18,34`; `unblock-room/handler:16-17` |
| `setup.createRoomType`, `createRoomUnit`, `upsertCatalogItem`, `upsertRatePlan` | Unique indexes (tx rolls back) | `schema.ts:166,210,510,634` |
| `setup.updateRoomType`, `updatePropertySettings`, `deletePhoto` | Sets values / not found | `update-room-type/handler:8-12`; `delete-photo/handler:15` |
| `inventory.setDaily`, `bulkUpdate`, `bulkUpdateRatePlan` | Absolute values / upsert | `inventory/apply-patch.server.ts:29`; `bulk-update-rate-plan/handler:22-31` |
| `housekeeping.setRoomStatus` | Sets value | `housekeeping/set-room-status/handler:8-11` |
| `staff.create` / `update` / `resetPassword` | Unique email / sets values | `staff/create-staff-user/handler:23-25` |
| `access.savePermissions` | Replace under lock | `access/save-permissions/handler:14-26` |
| `account.changePassword` | Second try fails on current password | `account/change-password/handler:16` |
| `channels.upsertMapping` | Unique `NULLS NOT DISTINCT` | `drizzle/0003…sql:92-93` |
| `channels.syncIcal` (NonTx) | Known refs skipped + unique `external_ref` | `channels/sync-ical/handler:43-53`; `schema.ts:345` |
| `channels.processOutbox` (NonTx) | `SKIP LOCKED` claim, rows marked SENT | `channels/process-outbox/handler:27,43` |

Some safe commands show an error on retry although the first try worked. Not changed.

## Design (binding)

DECISION: where idempotency lives
- A. Opt-in flag `idempotent: true` on the contract; `executeCommand` claims the key in the command's own transaction. One table.
- B. Every command. Would store SHA-256 of inputs holding passwords (`staff.*`, `account.changePassword`): offline guessable.
- C. Per-handler client ids (like `holdId`). New column and code per command.
- RECOMMEND: A.

| Topic | Rule |
| --- | --- |
| Transport | Header `Idempotency-Key` (UUID). Optional: without it, behaviour is as today (scripts, seed, tests, old tabs) |
| Key lifecycle (client) | Same command + same input keeps its key until the server answers `ok`. Success drops it, so a deliberate identical payment gets a new key and posts. Module-level map: survives component remount and in-app navigation |
| Replay | Original ack + `replayed: true`. No handler run, no writes, no audit row. UI says it was not recorded again (covers a later, intended repeat of an unconfirmed action: user sees the note and submits again) |
| Failures | Claim is in the same tx, so a failed command stores nothing; same key runs again |
| Concurrency | `INSERT … ON CONFLICT DO NOTHING` waits on the other tx: winner commits → loser replays; winner rolls back → loser runs. Claim is taken before any domain lock |
| Different payload or command, same key | 409 |
| Scope | PK `(property_id, actor_user_id, key)`; permission is re-checked before replay |
| Stored | `sha256(JSON.stringify([command, parsed input]))` + ack (ids, cents, confirmation code). No guest text, no PII in results |
| Retention | 24 h (DB clock). Each claim deletes that actor's older rows. No job |
| Audit | Unchanged; the key is not recorded |
| Reset script | Unchanged: transient rows, no FK to deleted tables (as with `booking_hold`) |

## Packages

```
P1: {
  kind: migration
  files: [src/lib/server/db/schema.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export const idempotencyKey = pgTable('idempotency_key'):
      propertyId 'property_id' → property.id (onDelete cascade) notNull
      actorUserId 'actor_user_id' → staffUser.id (onDelete cascade) notNull
      key uuid 'key' notNull (client-supplied, no default)
      requestHash 'request_hash' text notNull · result jsonb 'result' null · createdAt createdAt()
      primaryKey (propertyId, actorUserId, key)
  data: new empty table
  acceptance: typecheck; generated SQL creates only this table, its PK and 2 FKs
  tests: P6
}

P2: {
  kind: domain-kernel            # pure, isomorphic: flag + key lifecycle
  files: [
    src/lib/shared/cqrs/contract.ts, src/lib/shared/cqrs/pending-keys.ts, src/lib/shared/cqrs/pending-keys.test.ts,
    src/lib/shared/domain/uuid.ts, src/lib/features/booking-engine/wizard.ts
  ]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    contract.ts: Definition add `idempotent?: true`; CommandContract add `readonly idempotent?: true`;
      command() MUST copy def.idempotent (it lists fields one by one). Comment: ack must carry no PII or secrets; input no passwords
    uuid.ts: export function randomUuid(): string     # move the body of wizard.ts newHoldId() verbatim (getRandomValues; randomUUID is absent on plain-http LAN)
    wizard.ts: newHoldId stays exported under that name (re-export of randomUuid); session.svelte.ts imports it — do not edit that file
    pending-keys.ts:
      export function pendingKey(command: string, input: unknown): { key: string; settle(): void }
        # module-level Map<`${command} ${JSON.stringify(input)}`, key>; reuse until settle() deletes that one entry
  acceptance: typecheck; wizard.test.ts passes unmodified
  tests: pending-keys.test.ts: same input before settle → same key; after settle → new key; other input or command → other key;
    settling B keeps A's key; key passes z.uuid()
}

P3: {
  kind: domain-kernel            # CQRS kernel
  files: [src/lib/server/cqrs/idempotency.ts, src/lib/server/cqrs/execute.ts, src/lib/server/cqrs/endpoint.ts]
  depends_on: [P1, P2]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    idempotency.ts:
      export async function claimIdempotencyKey(tx: Tx, args: { actor: Actor; key: string; command: string; input: unknown }):
        Promise<{ replay: object } | { save: (result: unknown) => Promise<void> }>
      order: 1 delete rows of (actor.propertyId, actor.userId) with created_at < now() - interval '24 hours'
             2 insert { …, requestHash } onConflictDoNothing returning → inserted: return save (update result by PK)
             3 else select by PK → hash differs → conflict; else { replay: { ...result, replayed: true } }
    execute.ts: executeCommand ctx add `idempotencyKey?: string | undefined`
      only when contract.idempotent && ctx.idempotencyKey !== undefined:
        not z.uuid() → invalid('Invalid Idempotency-Key header')       # includes ''
        inside the transaction, before the handler: claim; replay → return it (skip handler and recordAudit)
        after recordAudit: save(result)
    endpoint.ts: staffCommand passes event.request.headers.get('idempotency-key') ?? undefined
  data: claim row first, then the handler's own locks (unchanged). No other transaction waits on this table except same actor + key
  security: authorize() and input parse run before the claim; lookups always by property + actor + key
  errors: conflict('This request was already used for a different action — reload the page and try again.') · invalid above
  callers: executeCommand in scripts/night-audit.ts, scripts/seed.ts, maintenance seeders, tests: optional field, no change.
    executeNonTxCommand, executePublicCommand, staffCommandNoTx: untouched
  acceptance: typecheck; endpoint.test.ts and existing integration tests pass unmodified
  tests: P6
}

P4: {
  kind: contract                 # one line each: `idempotent: true`
  files: [
    src/lib/features/folio/record-payment/contract.ts, src/lib/features/folio/refund-payment/contract.ts,
    src/lib/features/folio/post-charge/contract.ts, src/lib/features/reservations/create-reservation/contract.ts,
    src/lib/features/folio/open-split-folio/contract.ts, src/lib/features/setup/upsert-tax-rule/contract.ts,
    src/lib/features/setup/upload-photo/contract.ts, src/lib/features/setup/update-photo/contract.ts
  ]                              # last four depend on Q1
  depends_on: [P2]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  acceptance: typecheck; no name / path / input / result change
  tests: P6
}

P5: {
  kind: slice-ui                 # client retry behaviour
  files: [
    src/lib/shared/cqrs/client.ts, src/lib/shared/ui/action.svelte.ts,
    src/lib/features/folio/ui/FolioLedger.svelte, src/lib/features/folio/post-charge/PostChargeForm.svelte
  ]
  depends_on: [P2]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    client.ts: send(contract, input, f: Fetch = fetch, idempotencyKey?: string)    # header 'idempotency-key' only when given
    action.svelte.ts run():
      retry = contract.idempotent ? pendingKey(contract.name, input) : undefined; send(contract, input, undefined, retry?.key)
      !ok && retry && code NETWORK | INTERNAL → error.message =
        'We could not confirm this was saved. Try again without changing anything — it will not be recorded twice. If you change it, check the records first.'
      ok → retry?.settle(); data.replayed && retry → after invalidation leave
        error = { code: 'CONFLICT', message: 'Your earlier attempt had already saved this, so it was not recorded again.' }
        and still return data
    FolioLedger.svelte onRefund: the amount and reason are typed into prompt(); after a failed refund, prefill both prompts with the
      failed values for the same paymentId (askReason gets an optional default); clear on success. Else a reworded reason = new refund
    PostChargeForm.svelte: tempId = randomUuid()      # crypto.randomUUID() throws on plain-http LAN
  callers (send): hold-cart.ts, book checkout page: fourth arg optional, no change (checkout is in the unrelated refactor — untouched)
  errors: existing <ErrorNote>
  acceptance: typecheck; failed post then same button, same values → same header value; after success → new value
  tests: P2; manual
}

P6: {
  kind: test
  files: [src/lib/server/idempotency.integration.test.ts]
  depends_on: [P3, P4]           # 0012 applied to the test DB
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:
    - postCharge, recordPayment (partial), refundPayment (partial), reservations.create: same key twice → one ledger row /
      one reservation (sold_count +1), balance moved once, same ids, second ack replayed: true, one audit_event
    - race: Promise.all of two identical calls with one key, for recordPayment and reservations.create → one effect, both fulfil
    - deliberate repeat: new key, same input → two rows; no key → two rows
    - same key, other amount → CONFLICT, nothing written; same key on another command → CONFLICT
    - failed first try (overpayment) leaves no row; after fixing the cause the same key succeeds
    - another actor and another property with the same key are independent; actor without the permission → FORBIDDEN, no replay
    - openSplit, upsertTaxRule (create), uploadPhoto, updatePhoto move: retry → one effect
    - non-idempotent command with a key → no idempotency_key row; 'abc' and '' → VALIDATION
    - row aged 25 h (update created_at) is deleted on that actor's next claim
    - stored result for reservations.create contains no guest name / email / phone
    - HTTP adapter: staffCommand(RecordPayment, …) called twice with header 'Idempotency-Key' (stub DATABASE_URL to the test DB,
      pattern in cqrs/endpoint.test.ts) → one payment
  acceptance: file passes; all other tests pass unmodified
}
```

## Waves

| Wave | Packages | Orchestrator steps before it |
| --- | --- | --- |
| 1 | P1, P2 | — |
| 2 | P3, P4, P5 | `drizzle-kit generate --name=idempotency_key`, check SQL, migrate test DB |
| 3 | P6 | — |

**Hot-files:** `schema.ts` P1 · `shared/cqrs/contract.ts` P2 (wave 1) · `server/cqrs/*` P3 · `shared/cqrs/client.ts` P5. Untouched: `server/domain/*`, `enums.ts`, `audit/record.ts`, `audit-labels.ts`, `(app)/+layout.svelte`, `testkit.ts`, `seed.ts`, `package.json`, compose, nginx.

## Backward compatibility

- Contract flag, `send` argument, `executeCommand` ctx field: all optional. No contract name / path / input change.
- Acks of the eight commands gain `replayed: true` only on a replay; only `createAction` reads it.
- Old tabs open during deploy send no key → today's behaviour. A schema change to one of these inputs within 24 h of a lost response gives 409 "reload".

## Left out (on purpose)

- Keys for already-safe commands, including the two NonTx channel commands (no single transaction to claim in).
- Requiring the header: a script or API caller without it is unprotected.
- Surviving reload / another tab or device (Q2); "same amount twice within N minutes" warnings.
- Online booking (`holdId`), OTA webhook, night-audit script: already covered, not touched.
- Scheduled cleanup: an inactive user's few rows stay until their next keyed command.

## Assumptions

- A keyed replay is not worth an audit row (same as booking replay, `audit/record.ts:100`).
- POS or payment form remounted after a lost response and retyped differently = a new action; the message tells staff to check first.

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
node22 'npx drizzle-kit generate --name=idempotency_key'     # after wave 1
node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'
docker compose up -d --build
```

Manual, `http://localhost:8088`:
- Browser console on an in-house reservation: two `fetch('/api/folio/payments', …)` with one `idempotency-key` → one payment on the folio, second response `replayed: true` (proves nginx passes the header).
- DevTools offline → Record payment → message "We could not confirm…"; online → press again → one payment, header value unchanged.
- Record the same partial amount twice normally → two payments.

Close-out (orchestrator): PROJECT_CONTEXT §4 rule 2 / §5 (keyed commands; new command that is not safe to retry → `idempotent: true`); `docs/ARCHITECTURE.md` decision; delete the Obsidian `pending-idempotency.md` pending lines; `pending-deploys.md` (migration 0012); log.

## Checkpoint answers (user, 2026-12-26)
- Q1: all eight commands.
- Q2: reload limit accepted (key lives in tab memory).

## Design-review amendments (override the text above; each belongs to the named package)
- **A1 (P5, blocker):** add `src/lib/features/setup/upsert-tax-rule/TaxRulesEditor.svelte` to P5. In `add()` send the constant `sortOrder: 100`, not `rules.length`. Acceptance: no keyed create input contains a value derived from the current read model.
- **A2 (P5):** add `src/lib/features/reservations/create-reservation/NewReservationForm.svelte`. Navigate only when `result && !create.error`. On a replay stay on the form, show the ErrorNote plus a link to `appPath('/reservations/<id>')`, and clear guest and notes.
- **A3 (P5):** in `FolioLedger.svelte` onRefund, call `voidItem.clear()` and `transfer.clear()` before `refund.run(...)`, so the refund message is the one shown (check any other error that precedes refund in the `??` chain).
- **A4 (P3/P5):** key-reuse conflict text: "This request was already used for a different action. Reload the page and check the records before trying again." The unconfirmed-result text says "Try again today without changing anything". README/readiness note the 24 h limit.
- **A5 (P2):** `settle()` deletes only if `map.get(id) === key`; test that an old settle does not drop a newer key.
