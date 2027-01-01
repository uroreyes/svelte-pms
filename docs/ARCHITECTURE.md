# Hotel PMS & Guest Folio — Architecture

Source spec: `hotel_pms_guest_folio_project_specification.md`.

## Phase 1 — Architect

### Stack
| Layer | Choice |
| --- | --- |
| App | SvelteKit 2 (Svelte 5 runes), TypeScript `strict` |
| Styling | Tailwind CSS 4 |
| DB | PostgreSQL 17 (Docker), Drizzle ORM + `postgres.js` |
| Validation | Zod 4 (isomorphic contracts) |
| Tests | Vitest (unit + DB integration) |

```text
DECISION: Framework
STATUS: accepted
CONTEXT: Spec suggests React/Remix but allows adjustment; repo + CLAUDE.md target Svelte.
OPTIONS:
  A. SvelteKit — matches workspace standard, SSR + endpoints in one app.
  B. Remix — matches spec literally, contradicts workspace.
RECOMMENDATION: A — workspace standard wins; spec explicitly permits adjustment.
CONSEQUENCE: Optimistic UI done with Svelte runes instead of Remix fetchers.
```

### Vertical slices
Every use case is one folder under `src/lib/features/<module>/<slice>/`:

```text
features/folio/post-charge/
  contract.ts          isomorphic: name, path, Zod input, result type, allowed roles
  handler.server.ts    server: the only code that executes the use case
  *.svelte             optional slice-owned UI
routes/api/folio/charges/+server.ts   3-line adapter: export const POST = staffCommand(contract, handler)
```

Slices never import each other. Cross-slice rules live in a small kernel:
- `lib/shared/domain/*` — pure, isomorphic rules (dates, money, availability, folio math, iCal).
- `lib/server/domain/*` — transactional building blocks shared by several slices
  (inventory locking, reservation factory, folio ledger, ARI outbox).

### CQRS when consuming the API
| | Command | Query |
| --- | --- | --- |
| HTTP | `POST` (JSON body) | `GET` (query string) |
| Server adapter | `staffCommand` / `publicCommand` | `staffQuery` / `publicQuery` |
| Transaction | exactly one per command (wrapped by adapter) | none, plain reads |
| Returns | ack only (`{ id }`, `{ code }`, counts) | UI-shaped read model (DTO) |
| Client | `send(contract, input)` → `invalidate(dep)` | `ask(contract, params, fetch)` in `load` |

Envelope: `{ ok: true, data } | { ok: false, error: { code, message, details } }`.
Pages never read the DB directly — `+page.ts` loads go through query endpoints with SvelteKit `fetch`
and `depends('app:<module>')`; mutations call commands then `invalidate`, with optimistic rows for
folio postings.

```text
DECISION: Inventory column semantics
STATUS: accepted
CONTEXT: Spec has `available_count` that is both manager-overridable and "deducted" on booking.
         A single mutable counter loses either the override or the deduction.
OPTIONS:
  A. available_count = sellable allotment, sold_count = consumed; remaining = available - sold.
  B. One counter decremented on booking; overrides overwrite it.
RECOMMENDATION: A — overrides never erase bookings; invariant sold <= available enforced on override.
CONSEQUENCE: Overrides below sold_count are rejected (409) with the offending dates. OTA ingest may
             exceed it and flags the reservation `overbooked`.
```

```text
DECISION: Rate snapshot
STATUS: accepted
CONTEXT: Rates change after booking; posted room charges must match the quoted price.
OPTIONS:
  A. reservation_night(reservation_id, date, rate_cents) captured at booking.
  B. Recompute from RoomInventoryDaily at posting time.
RECOMMENDATION: A — guest pays what was quoted; also gives KPIs a clean room-revenue source.
CONSEQUENCE: Rate edits only affect future bookings.
```

## Phase 2 — Auditor refinements (applied)
1. **Lock order** — inventory rows are always locked `ORDER BY date` for one room type → no deadlocks
   between concurrent bookings. Missing daily rows are created with `INSERT … ON CONFLICT DO NOTHING`
   before `SELECT … FOR UPDATE` so first-time dates are lockable.
2. **Room double-assignment** — guarded in the DB, not just app code: `EXCLUDE USING gist
   (room_unit_id WITH =, daterange(check_in, check_out) WITH &&)` for active reservations.
3. **Immutable ledger** — `folio_item` / `folio_payment` have `BEFORE UPDATE OR DELETE` triggers that
   raise. Voids are negative reversal rows (`reverses_item_id` unique ⇒ no double void).
4. **Folio totals** are a projection updated in the same transaction while the folio row is locked.
5. **Server-authoritative pricing** — booking re-quotes; client `expectedTotalCents` mismatch → 409
   `PRICE_CHANGED`.
6. **Transactional outbox** for ARI push — enqueue in the booking/inventory tx, deliver out-of-band
   with `FOR UPDATE SKIP LOCKED`.
7. **Tenant isolation** — every staff handler scopes by `actor.propertyId`.
8. Handlers receive `ctx.db` (no singleton import) ⇒ directly testable against a real DB.

## Phase 4 — Security notes
- Session cookie: random 256-bit token, only SHA-256 stored, `httpOnly`, `sameSite=lax`, `secure` in prod.
- Permission check per contract (one key each, 23 keys, editable per property in Setup → Roles & permissions; Super admin fixed). Grid edits audited as "Role permissions changed". Staff users managed in Setup → Staff (PR-03); temporary passwords force a change before any other access; deactivation revokes sessions immediately.
- OTA webhook: HMAC-SHA256 over raw body, constant-time compare; idempotent on `(source, external_ref)`.
- iCal import: https-only + DNS resolution rejects private/loopback/link-local ranges (SSRF), size + timeout caps.
- iCal export: unguessable per-mapping token, no guest PII in events.
- Public booking: per-IP rate limit; confirmation lookup requires code **and** last name.
- Guest ID numbers are encrypted at rest (AES-256-GCM envelope `v1:<keyId>:<iv>:<tag>:<ct>`, AAD bound to the guest row, keyring via `PII_ENCRYPTION_KEY` / `PII_ENCRYPTION_PREVIOUS_KEYS`, DB CHECK rejects plaintext). Read models show only `••••` + `id_document_last4`; nothing decrypts outside key rotation (`scripts/reencrypt-id-documents.ts`).
- CSP + `X-Frame-Options`/`nosniff`/`Referrer-Policy` headers.

## RBAC — roles & permissions (2026-11-15)

```text
DECISION: Role model
STATUS: accepted
CONTEXT: Hotels need to tune who can do what per feature without code changes; custom roles would need role CRUD and a staff_user migration.
OPTIONS:
  A. Fixed roles + editable matrix — staff_role enum (ADMIN shown as "Super admin", MANAGER, REVENUE_MANAGER, FRONT_DESK, POS); grid edits permissions per role per property.
  B. Custom roles table — flexible, but role CRUD + data migration + PR-03 rewrite.
RECOMMENDATION: A — covers the need at a fraction of the change; B can reuse the same permission keys later.
CONSEQUENCE: Adding a role is an enum migration. ADMIN is immutable (code + DB CHECK) → no lockout.
```

```text
DECISION: Permission storage and granularity
STATUS: accepted
CONTEXT: Defaults must apply to new properties and future keys without data migrations; ALTER TYPE … ADD VALUE can't be used in the same migration transaction.
OPTIONS:
  A. Overrides on code defaults — role_permission(property_id, role, permission, granted) stores only cells that differ from DEFAULT_GRANTS; 23 keys (view/manage per feature + void payment, night audit, CSV export, full audit log, roles.manage).
  B. Materialized matrix — one row per granted cell, seeded per property.
RECOMMENDATION: A — no data migration, "reset" = delete rows, new keys get defaults automatically.
CONSEQUENCE: Effective set = defaults ⊕ overrides, then requires-graph closure (e.g. frontDesk.manage needs folio.view); unknown/locked keys ignored.
```

```text
DECISION: Enforcement point
STATUS: accepted
CONTEXT: Contracts declared role lists; nav hid items separately.
OPTIONS:
  A. Each contract declares exactly one `permission` key (or 'public'); the executor loads effective permissions per call (ADMIN skips the query) and passes them on ctx.
  B. Permissions on the session Actor — every in-memory actor (tests, scripts) changes; grid edits apply only at next login.
RECOMMENDATION: A — one enforcement point, fail-closed, changes apply on the next request.
CONSEQUENCE: Nav, page buttons and page loads read `actor.permissions` from the (app) layout and redirect instead of 403. A test pins every contract → key.
```

## Staff management — PR-03 (2026-11-15)

```text
DECISION: Staff escalation guard
STATUS: accepted
CONTEXT: staff.manage is grantable in the RBAC grid, so "manager may manage staff" must not let anyone mint or control accounts more powerful than themselves.
OPTIONS:
  A. Subset rule — an actor may create/edit/deactivate/reset a user only if that user's role (current and requested) has effective permissions ⊆ the actor's, re-loaded under the property lock.
  B. Fixed role hierarchy (ADMIN > MANAGER > …) — simple, but ignores grid edits (a Front desk granted staff.manage could create Managers).
RECOMMENDATION: A — follows the grid automatically; Super admins (only holders of roles.manage) are manageable only by Super admins.
CONSEQUENCE: Managers can manage other Managers (checkpoint answer). Grid drift is fail-closed. Last active Super admin is protected under the same lock.
```

```text
DECISION: Forced password change and self-service
STATUS: accepted
CONTEXT: Temporary passwords must be replaced before use, and every role (incl. POS with no grid keys) must be able to change its own password.
OPTIONS:
  A. 'authenticated' contract permission + must_change_password gate in authorize() and the (app) layout — one escape route (account.changePassword).
  B. A grid permission for "change own password" — could be unticked, locking users out.
RECOMMENDATION: A — the gate covers every API (403) and page (303 → /account/password) from two choke points.
CONSEQUENCE: Deactivate / reset revoke sessions in the command transaction; own change keeps the current session; login re-checks the hash after creating the session (closes a reset-during-login race).
```

## Operational data reset (2026-11-15)

```text
DECISION: Bypassing append-only triggers for a go-live reset
STATUS: accepted
CONTEXT: Before go-live, demo/test bookings and their ledger rows must be removed per property, but folio_item, folio_payment, folio_item_tax and audit_event are append-only by trigger.
OPTIONS:
  A. Ops script disables the four named triggers inside one transaction (after locking every touched table SHARE ROW EXCLUSIVE), deletes property-scoped rows, re-enables and verifies pg_trigger before commit.
  B. session_replication_role = replica — also disables FK enforcement, which proves the delete order.
  C. A tx-local setting checked by forbid_ledger_mutation() — a permanent bypass any app query could enable.
RECOMMENDATION: A — no standing bypass, FKs stay on, all-or-nothing (DDL is transactional).
CONSEQUENCE: `scripts/reset-operational-data.ts` is CLI-only (never on boot): dry run by default, --confirm <slug>, refuses after any invoice unless --force, operator must be an active Super admin; the property's audit log is replaced by one "Operational data reset" row. The app DB role is a superuser/owner, so the triggers are a guard against bugs, not against a hostile DB user — a least-privilege role is later hardening.
```

## First install — PR-02 (2026-11-15)

```text
DECISION: Production bootstrap instead of demo seed
STATUS: accepted
CONTEXT: The migrate container seeded the demo hotel and demo logins into every empty database, including production; staging runs without Docker.
OPTIONS:
  A. Demo seed opt-in (SEED_DEMO=true) + a bootstrap CLI (bootstrap.mjs / scripts/ops/bootstrap.sh) creating one property, one Super admin with a one-time password, and the night-audit system user; refuses when any property exists unless --allow-existing-properties.
  B. First-run web setup wizard — no shell needed, but an unauthenticated "claim this install" window on a public host.
RECOMMENDATION: A — no unauthenticated window; the password never travels as an argument and must be changed at first sign-in.
CONSEQUENCE: Fresh databases stay empty until someone with shell access bootstraps. A mistyped re-run can't silently create a second hotel. Slug/email races are classified from the unique constraint name (LOCK TABLE property only serialises bootstrap vs bootstrap).
```

## Sub-path deployment (2026-11-17)

```text
DECISION: Sub-path deployment via build-time BASE_PATH
STATUS: accepted
CONTEXT: Staging shares the host app.flowstackdigital.xyz with other apps (Magento, WordPress, PHP) and is served at /svelte-pms behind the host nginx; local dev and the Docker stack must stay at root with no configuration.
OPTIONS:
  A. Subdomain — clean origin isolation, needs DNS + certificate per app (declined by the owner for staging)
  B. Sub-path with kit.paths.base from BASE_PATH (build-time), paths.relative=false, one seam src/lib/shared/paths.ts (appPath/routePath), cookie Path=base
  C. Proxy strips the prefix and rewrites HTML/redirects — no app change, breaks absolute URLs, cookies and client-side fetches
RECOMMENDATION: B — the framework owns the prefix; one validated value, one module that applies it.
CONSEQUENCE: Easier: same code runs at root or under any prefix; a guard test (paths.guard.test.ts) fails on root-absolute URL literals. Harder: the base is baked into the build (one build per prefix); every new link/redirect/fetch must go through appPath(). SECURITY: under a sub-path the PMS shares its origin with every sibling app on the host. An XSS in any of them can call the PMS API with a signed-in staff member's session; the Path-scoped cookie only keeps the token away from sibling backends and is NOT a security boundary. Accepted for staging (demo data only); production must run on its own origin (subdomain) — re-review before any real guest data.
```

## Known gaps / next steps
- OTA adapters are a generic signed-JSON push; real Booking.com/Agoda/Expedia APIs need partner credentials.
- Receipt "PDF" = print-optimised page (browser *Save as PDF*).
- Early check-out does not release unused future nights.
- In-memory rate limiter is per-process; use Redis when horizontally scaling.

```text
DECISION: Temporary room holds and idempotent online booking
STATUS: accepted (2026-12-26)
CONTEXT: Guests need the room kept while they check out, and a retried confirm must not book twice.
OPTIONS:
  A. Hold rows with expires_at, subtracted from availability; browser-made holdId keys hold and booking — no scheduler, covers public booking only
  B. Increment sold_count at hold time + sweeper job — needs a scheduler (PR-05 open)
  C. Generic Idempotency-Key in the CQRS executors — covers staff money commands, more work
RECOMMENDATION: A — correct without a job; C remains a follow-up for staff actions.
CONSEQUENCE: Front desk can see "sold out" while a guest holds the last room. Anonymous holds are capped per address, which address rotation bypasses until CAPTCHA (PR-14).
```

```text
DECISION: Guest accounts required for online booking
STATUS: accepted (2026-12-26)
CONTEXT: The owner wants guests to log in or sign up before booking; production mail is not set up yet.
OPTIONS:
  A. Email + password, per property, own tables and cookie; mail optional (SMTP env, Mailpit locally), sent after commit
  B. Social sign-in — needs provider credentials; excludes guests without one
RECOMMENDATION: A — works without any outside service.
CONSEQUENCE: Browsing and holds stay public; CreateBooking requires a guest session. Email is not proven at signup, so accounts never match bookings by address. No outbox: a failed mail is lost until resent. No per-account lockout (PR-26). Guest data is in PR-22 erasure scope.
```

```text
DECISION: Idempotency keys for staff commands that are unsafe to retry
STATUS: accepted (2026-12-26)
CONTEXT: A lost response or double submit could post money, a reservation or a tax rule twice.
OPTIONS:
  A. Per-command unique constraints — no new table; identical repeats are legitimate, so nothing natural to constrain
  B. Contracts marked `idempotent: true` take an Idempotency-Key, claimed in the command's transaction
RECOMMENDATION: B — one mechanism, and only the eight commands that need it store request hashes.
CONSEQUENCE: A new unsafe command must set the flag, and its input must not contain values derived from the read model. Keys live in tab memory and are kept 24 h.
```

```text
DECISION: GCash / bank transfer bookings wait for front desk confirmation
STATUS: accepted (2026-12-28)
CONTEXT: Guests pay by QR outside the app and email proof, so nothing can verify payment automatically. The old bank deposit option confirmed instantly and recorded no money.
OPTIONS:
  A. PENDING reservation that holds the room until staff confirm or reject — simple, no scheduler; unpaid bookings need manual rejection
  B. Auto-release after N hours — frees rooms itself; needs a scheduler and expiry rules
RECOMMENDATION: A — chosen by the owner; a cap of 2 pending bookings per guest account limits abuse.
CONSEQUENCE: Money is recorded once, at confirmation. Staff must watch "Awaiting transfer payment". The system sends no email for this flow.
```

```text
DECISION: Login lockout is held in memory
STATUS: accepted (2026-12-28)
CONTEXT: Per-address limits do not slow a distributed guess at one account.
OPTIONS:
  A. In-memory counter per account — no migration; cleared by a restart, per process
  B. Columns on the account tables — survives restarts; migration and write on every failed login
RECOMMENDATION: A — one app process today.
CONSEQUENCE: Anyone who knows an email can lock it for 15 minutes. A second app instance needs B.
```

```text
DECISION: Erasure anonymises guest rows and keeps the ledger
STATUS: accepted (2026-12-28)
CONTEXT: Guests can ask to be erased, but folio and audit rows are append-only and invoices have legal retention.
OPTIONS:
  A. Anonymise guest, booking and non-invoiced billing fields; delete the online account
  B. Delete rows — breaks ledger references
RECOMMENDATION: A — totals still reconcile.
CONSEQUENCE: Invoiced folios keep billing name and tax details. Retention follows every chain of shared emails and accounts, so it errs towards keeping.
```

```text
DECISION: Occupancy limits and the nightly price breakdown
STATUS: accepted (2027-01-01)
CONTEXT: Rooms had a fixed maximum and rate plans already charged extra adults and children, but the maximum could not be edited and the extra charges were hidden inside one nightly price. Guests and staff need to see them before confirming, on the booking and on the bill.
OPTIONS:
  A. Separate folio lines for additional guests: clear on the bill, but taxes round per line, so bill and quote can differ, and "one ROOM line per night" no longer identifies a posted night.
  B. One all-in nightly price with its breakdown stored next to it: totals and taxes stay as they are; the breakdown explains the price.
RECOMMENDATION: B. The quote, the stored nights and the bill keep one source of truth (reservation_night.rate_cents).
CONSEQUENCE:
  - Maximum (plus optional adult / child maximum) per room type; included guests and charges per rate plan. New ones default to 6 / 4 / 0.
  - A CHECK keeps base + extras equal to rate_cents. Nights booked before migration 0015 have no breakdown and show as "Room rate".
  - Limits are checked on create, on a party or room-type change, and on a move to another room type. Date-only changes of older bookings over a lowered limit still pass.
  - An in-house party change keeps the booked base rate, and voids and re-posts nights already on an open folio. The change covers the whole stay, also nights before an added guest arrived.
  - OTA bookings over the limit are rejected.
```
