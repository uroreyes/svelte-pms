# Handover — Protection and upkeep (PR-29, PR-14, PR-26, PR-25, PR-22)

Five items, one commit each. Ship order: **A** CI (PR-29) → **B** PR-14 → **C** PR-26 → **D** PR-25 → **E** PR-22 (largest). CI goes first so it checks the rest. A–D ship alone; **E requires B** (B1's account-row lock).

## Decisions (user confirmed the recommended defaults)

| # | Item | Topic | Decided | Not chosen |
| --- | --- | --- | --- | --- |
| Q1 | PR-14 | Bot check on online booking | **Booking limit only, no captcha.** PR-14 stays 🟡: "scripted booking without a captcha token is rejected" is not met. | Cloudflare Turnstile; confirmed email before booking |
| Q2 | PR-14 | Cap on upcoming unpaid bookings | **3** per account or contact email (includes the existing 2 pending-transfer cap) | another number |
| Q3 | PR-26 | Lockout rule | **10 tries in 15 min → locked 15 min**, staff and guests; counter in memory (app restart clears it = emergency unlock) | stored in the database |
| Q4 | PR-22 | Retention | **24 months after last check-out**, as `--months` on the scheduled command (no Setup screen) | Setup → Property field |
| Q5 | PR-22 | Invoiced folios | **Keep** bill-to name, company, tax ID, address. Guest record still shows "Anonymised"; receipt still shows the name. | erase there too |
| Q6 | PR-22 | Who may erase | **Super admin + Manager**, permission `guests.erase` (editable in the roles grid). No guest self-service. | Front desk; reuse `setup.manage` |
| Q7 | PR-22 | What "erase this guest" covers | **Every stay under the same email in this hotel, plus their online account**, after a preview of exactly which records | one reservation's guest only |
| Q8 | PR-25 | Alerts | **Email to `ALERT_EMAIL`** over the existing SMTP | webhook; Sentry/GlitchTip |
| Q9 | PR-29 | End-to-end browser tests | **Later.** PR-29 stays 🟡. | add Playwright now |

## Deps

- npm: **none**.
- GitHub Actions (hosted, free tier): `actions/checkout`, `actions/setup-node`, Docker image `postgres:17-alpine`.

## Header

- **Scope:** PR-29 (CI part), PR-14, PR-26, PR-25, PR-22.
- **"Done when" (verbatim):**
  - PR-14: "A scripted booking without a captcha token is rejected · a repeat-email cap is enforced." → line 2 planned; line 1 open (Q1).
  - PR-26: "10 bad passwords from rotating IPs lock the account for 15 minutes." → C.
  - PR-22: "Guests older than the policy show "Anonymised" · the folio totals still reconcile · the erasure is recorded in the audit log." → E.
  - PR-25: "A thrown error in a handler reaches the alert channel within a minute, with the command name and request id." → D.
  - PR-29: "Every PR runs the pipeline green · the E2E suite covers the 6 golden paths." → line 1 planned; line 2 deferred (Q9).
- **Migrations planned:** none. No schema change in any item.
- **Routes new:** `/api/guests/erase`, `/api/guests/erase-preview`. **Pages / nav:** none; one button and dialog on the reservation page.
- **Permissions:** `guests.erase` (new). **Audit labels:** `guests.erase` = "Guest data erased", `guests.retention` = "Guest data retention run". **PII_KEYS:** none (no new personal input).
- **Env new:** `ALERT_EMAIL`.
- **Skills used:** writing-and-executing-plans, brainstorming.
- **Security-sensitive:** B1 (locks, abuse), C1–C2 (auth), D1–D3 (PII in logs/alerts), E2–E5, E7 (PII, destructive writes).
- **Conventions:** Obsidian vault not reachable on this machine; not read. `PROJECT_CONTEXT.md` §1 says "not a git repository"; it is one now (orchestrator may fix).
- **Do not touch:** `src/lib/features/booking-engine/ui/.AuthPanels.svelte.swp`.

---

## A — CI (PR-29)

```
A1: {
  kind: ops
  files: [.github/workflows/ci.yml]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans]
  signatures:
    on: push (all branches) · pull_request to main · concurrency per ref, cancel-in-progress
    permissions: contents: read
    job test (ubuntu-latest):
      service postgres:17-alpine — POSTGRES_USER=pms, POSTGRES_PASSWORD=<throwaway literal>, POSTGRES_DB=pms_test, port 5432, pg_isready health check
      job env TEST_DATABASE_URL=postgres://pms:<pw>@localhost:5432/pms_test      # unset = integration tests silently skip
      steps: checkout · setup-node 22 (cache npm) · npm ci · npm run check · DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate · npm test · npm run build · npm run build:tools
    job images (needs: test): docker build -f docker/app/Dockerfile . · docker build -f docker/migrate/Dockerfile . · docker build docker/nginx
  security: no repository secrets; no deploy step; no artifact upload
  acceptance: first run on a pushed branch is green; test log shows integration files run (not skipped); a failing typecheck or test turns the run red
  tests: the run itself
}
```
- Use the current major of both actions (v6 or later).
- A first-run failure that only happens on Linux CI → fix in a follow-up package, do not weaken the workflow.
- Orchestrator / user: optionally require this check on `main` (GitHub branch protection setting).
- Deferred: Playwright golden paths (login, book, check-in, post charge, checkout, POS lookup); `npm audit` step (PR-24); fail-on-warnings (PR-30).

---

## B — Booking cap (PR-14)

Already there: sign-in required to book; 5 bookings/min and 30 holds/min per address; 10 held rooms per address; 5 sign-ups per 10 min; 2 pending-transfer bookings per account. Missing: pay-at-hotel bookings are unlimited.

```
B1: {
  kind: handler
  files: [src/lib/features/booking-engine/create-booking/handler.server.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    const MAX_UNPAID_BOOKINGS = 3
    replaces assertUnderPendingCap with assertUnderBookingCaps(tx, { propertyId, accountId, contactEmail, today, byTransfer })
  data:
    runs for EVERY payment choice, after the hold replay return and date check, before the guest insert
    locks in order: guest_account row FOR NO KEY UPDATE (no row → unauthenticated()) → pg_advisory_xact_lock(14, hashtext(propertyId || ':' || lower(email))) → (later) inventory
    count = distinct booking.id, booking ⋈ reservation ⋈ guest, booking.propertyId = property,
      AND (booking.guestAccountId = accountId OR lower(guest.email) = lower(contactEmail))
      AND reservation.checkOut > today
      AND (status = 'PENDING' OR (status = 'CONFIRMED' AND booking.transferReference IS NULL))
    existing pending-transfer cap (2, byTransfer only) kept, checked first, message unchanged
  security: same message whether the account or the email matched
  errors: conflict('You have reached the limit of upcoming unpaid bookings. Please contact the front desk to book more.')
  acceptance: typecheck; 4th upcoming unpaid booking → 409 and nothing written; replay of an earlier holdId still returns its ack
  tests: B2
}

B2: {
  kind: test
  files: [src/lib/server/booking-caps.integration.test.ts]
    # plus, only if the full suite fails on the new cap: audit, booking-calendar, booking-hold, booking-mail-routes, booking-notifications,
    # booking-wizard, guest-account, pms, pricing, reset-operational-data, transfer-booking (.integration.test.ts)
    # fix = distinct account + contact email; never raise or bypass the cap
  depends_on: [B1]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:
    3 pay-at-hotel OK, 4th CONFLICT, inventory and booking rows unchanged
    same contact email (different case) across two accounts counts together
    cancelled, past-checkout and transfer-confirmed bookings do not count
    race: 6 parallel books by one account with stock for all → exactly 3 succeed
    race: 6 parallel books, different accounts, one contact email → exactly 3 succeed
    other property's bookings do not count
  acceptance: full suite green
}
```

---

## C — Login lockout (PR-26)

```
C1: {
  kind: domain-kernel
  files: [src/lib/server/security/rate-limit.ts, src/lib/server/security/security.test.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    export const LOCKOUT_ATTEMPTS = 10; export const LOCKOUT_MS = 15 * 60_000
    export function takeLoginAttempt(key: string, now?: number): boolean
      # counts BEFORE the password check (parallel guesses cannot overshoot); attempt 10 restarts the 15 min clock;
      # attempt 11+ false; refused attempts do not extend the lock
    export function clearLoginAttempts(key: string): void
  data: same in-memory map and sweep as rateLimit; rateLimit behaviour unchanged
  acceptance: unit cases pass
  tests: 10 allowed, 11th refused; still refused 14 min 59 s after the 10th; allowed at 15 min; clear resets; keys independent
}

C2: {
  kind: route-adapter            # three sign-in/verify call sites
  files: [src/routes/login/+page.server.ts, src/lib/server/auth/guest-account.ts, src/lib/features/account/change-password/handler.server.ts]
  depends_on: [C1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    message everywhere: 'Too many failed attempts. Try again in 15 minutes.'
    staff login: after the user lookup, before verifyPassword → takeLoginAttempt(`staff:${email}`); refused → recordAuthEvent 'auth.loginFailed', fail(429, { email, message }); clear only after the post-session hash re-check passes
    loginGuest: key `guest:${propertyId}:${email}`; refused → new DomainError('RATE_LIMITED', message); clear after the session is created
    changeOwnPassword: key `password:${actor.userId}`; refused → DomainError('RATE_LIMITED'); clear on success
  security: identical behaviour and message for unknown emails (no account enumeration); per-address limits stay
  errors: RATE_LIMITED (429) through existing fail() / guest-form failed() / ErrorNote
  acceptance: typecheck; correct password during a lock is refused
  tests: C3
}

C3: {
  kind: test
  files: [src/lib/server/lockout.integration.test.ts]
  depends_on: [C2]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:
    staff: call actions.default of routes/login with 10 different getClientAddress values → 11th (correct password) 429; no session row
    staff: success before the 10th resets the count; unknown email locks the same way
    guest: same through loginGuest; same email at another property not locked
    parallel: 25 concurrent wrong passwords → at most 10 reach verification (11+ refused)
    change password: 11th attempt RATE_LIMITED
    mock $env/dynamic/private as in booking-mail-routes.integration.test.ts
  acceptance: file passes; full suite green
}
```

---

## D — Error alerting (PR-25)

```
D1: {
  kind: domain-kernel
  files: [src/lib/server/observability/report.ts, src/lib/server/observability/report.test.ts, src/lib/server/observability/alert-mail.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    export interface ErrorReport { requestId: string; source: string; errorName: string; code: string | null; at: string }
    export type AlertSink = (r: ErrorReport) => Promise<void>
    export function setAlertSink(sink: AlertSink | null): void
    export function reportError(e: unknown, ctx: { source: string; requestId?: string }): Promise<void>   # never throws or rejects
    export function mailAlertSink(mail: GuestMail, to: string): AlertSink
  data:
    log: one console.error JSON line { level:'error', time, requestId, source, name, code, message: errorSummary(e), stack }
      errorSummary = maintenance/error-summary.ts (no SQL, no params); stack = only lines starting "    at "
    code = pgErrorCode(e) ?? string e.code ?? null
    alert caps (rateLimit): 1 per source+name+code per 15 min; 10 per hour overall
      order: check the per source+name+code key FIRST; consume the global cap only when it passes
      (repeats of one error must not use up the hourly budget)
    mail: subject `[PMS] Error in <source>`; body: source, request id, time, error name, code
  security: alert mail carries NO error message, input or stack; sink failure logged by name only and not re-reported; imports no $env, db or mail singleton
  acceptance: unit cases pass
  tests: log line parses and contains no params/SQL from a Drizzle-style wrapped error; sink receives source + requestId; duplicate suppressed;
    20 repeats of one error then a different error → the different one still alerts; rejecting or throwing sink does not escape
}

D2: {
  kind: route-adapter            # cqrs + hooks wiring
  files: [src/lib/server/cqrs/errors.ts, src/lib/server/cqrs/endpoint.ts, src/lib/server/cqrs/endpoint.test.ts, src/hooks.server.ts, src/app.d.ts, src/routes/api/public/channels/webhook/+server.ts, src/routes/api/reports/export/+server.ts]
  depends_on: [D1, D3]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    toApiError(e: unknown, context: string, requestId?: string)      # unknown errors → void reportError(...) instead of console.error(e)
    respond(name, run, okStatus = 200, requestId?: string)
    App.Locals.requestId: string
    hooks: requestId = X-Request-ID when it matches /^[A-Za-z0-9-]{8,64}$/ else randomUUID(); set before any DB call; response header x-request-id
    export const init: ServerInit → setAlertSink(alertSink())
    export const handleError: HandleServerError → status >= 500: void reportError(error, { source: event.route.id ?? 'unknown', requestId }); return { message: 'Internal Error' }
  data: callers of respond: endpoint adapters, webhook route; of toApiError: endpoint respond, reports/export route, auth/guest-form (unchanged, DomainError only). All adapters pass event.locals?.requestId
  security: never use url.pathname as source (iCal token is in the path)
  errors: response bodies and statuses unchanged; DomainError and mapped pg codes never alert
  acceptance: typecheck; a handler throwing a plain Error via staffQuery → 500 'Unexpected server error', sink called with contract name + request id
  tests: endpoint.test.ts — that case; DomainError does not call the sink
}

D3: {
  kind: ops
  files: [src/lib/server/config.ts, scripts/night-audit.ts]
  depends_on: [D1]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    config: export function alertSink(): AlertSink | null      # ALERT_EMAIL set AND guestMail() non-null; warn once (names only) if ALERT_EMAIL set but mail off
    night-audit: on failure → setAlertSink from process.env (mailSettings + smtpMailer + mailAlertSink), await reportError(e, { source: 'night-audit', requestId: randomUUID() }); exit code stays 1
  security: script reads process.env itself; no $env there
  acceptance: typecheck; night audit against an unreachable DB with Mailpit configured sends one alert and exits 1
  tests: manual
}

D4: {
  kind: ops
  files: [docker/nginx/default.conf, docker-compose.yml, .env.example]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans]
  signatures:
    nginx: proxy_set_header X-Request-ID $request_id;
    compose app env: ALERT_EMAIL: ${ALERT_EMAIL:-}
    compose migrate env (night audit): SMTP_URL, MAIL_FROM, APP_URL, ALERT_EMAIL, all ${…:-}
    .env.example: ALERT_EMAIL= with one comment line
  acceptance: docker compose config succeeds; response through nginx has x-request-id
  tests: manual
}
```
Deferred (not in "Done when"): pino, Sentry/GlitchTip, alerts on outbox `FAILED` rows, guest-form / after-commit failures (logged only), external uptime monitor on `/healthz` (host-side or outside service; a check on the same host cannot report the host being down).

---

## E — Retention and erasure (PR-22) — requires B

Rules (binding):
- Never write `folio_item`, `folio_payment`, `folio_item_tax`, `audit_event`. Audit input is already redacted at write time.
- Guest → `first_name 'Anonymised'`, `last_name 'Guest'`, `email/phone/id_document_type/id_document_number/id_document_last4 = NULL` (both ID columns together: CHECK).
- Their bookings → `billing_name/company/address/tax_id = NULL`, `guest_account_id = NULL`. Their reservations → `notes = NULL`.
- Their folios **without** `invoice_number` → `payer_name 'Anonymised Guest'`, `company_name/tax_id/billing_address = NULL`. Invoiced folios unchanged (Q5).
- Kept: amounts, dates, codes, `transfer_reference`, `deposit_reference`, `external_ref`.
- LIVE = status `PENDING | CONFIRMED | CHECKED_IN`. Refused / skipped: any LIVE stay, or an `OPEN` folio with `balance_cents <> 0`.
- Account deletion: `booking.guest_account_id` has no `onDelete` → first NULL it on **all** property-scoped bookings of the account (including bookings whose guest has another email; those guests are NOT anonymised). Their reservations still count as blockers. Sessions/tokens cascade.
- Manual erase: matching = the target's email (typed, unverified) → staff must see the matched guests AND account before confirming; the command erases only the previewed sets.
- Retention: email/account matching may only **protect** a record, never add one.
- Known residue (README): free-text void/refund reasons on ledger rows; backups until they rotate out; mail-server logs.

```
E1: {
  kind: domain-kernel            # pure rules + catalogue
  files: [src/lib/shared/domain/erasure.ts, src/lib/shared/domain/erasure.test.ts, src/lib/shared/domain/permissions.ts, src/lib/shared/domain/permissions.test.ts, src/lib/shared/domain/audit-labels.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    export const ANONYMISED = { firstName: 'Anonymised', lastName: 'Guest' } as const
    export const isAnonymised: (g: { firstName: string; lastName: string }) => boolean
    export function retentionCutoff(today: IsoDate, months: number): IsoDate      # calendar months back, day clamped to month end
    permissions: key 'guests.erase'; group { feature: 'guests', label: 'Guest data', 'Erase guest personal data' }; PERMISSION_REQUIRES ['reservations.view']; MANAGER inherits
    audit labels: 'guests.erase', 'guests.retention'
  acceptance: cutoff('2030-03-31', 1) = '2030-02-28'; cutoff('2030-03-01', 24) = '2028-03-01'; permission key count 24 → 25
  tests: erasure.test.ts; permissions.test.ts count pins + FRONT_DESK lacks the key
}

E2: {
  kind: domain-kernel
  files: [src/lib/server/domain/guest-erasure.ts]
  depends_on: [E1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    matchGuests(db: Executor, propertyId, reservationId): Promise<{ email: string | null; guestIds: string[]; accountIds: string[] }>
      # THE matching rule, used by preview and erase. target = guest of the reservation (property-scoped, else notFound('Reservation'));
      # guestIds = target + property guests with lower(email) = lower(target.email), sorted (no email → target only);
      # accountIds = property accounts with email = lower(target.email), sorted (0 or 1: email is unique per property).
      # Never expands to other emails on an account's bookings
    findBlockers(db: Executor, propertyId, ids: { guestIds: string[]; accountIds: string[] }):
      Promise<{ guests: { guestId: string; reason: Reason }[]; accounts: { accountId: string; reason: Reason }[] }>
      # Reason = 'LIVE_STAY' | 'OPEN_BALANCE'; accounts = reservations of ANY booking of the account; read-only; used by preview, dry run and lockErasable
    lockAccounts(tx, propertyId, accountIds: string[]): Promise<string[]>                  # FOR UPDATE, by id
    lockErasable(tx, propertyId, ids: { guestIds: string[]; accountIds: string[] }):
      Promise<{ eligible: string[]; blockedGuests: {…}[]; blockedAccounts: {…}[] }>
      # locks reservations (by id) and folios of the guests AND of every booking of the accounts, then findBlockers;
      # account-booking guests are never added to eligible
    anonymiseGuests(tx, propertyId, guestIds: string[]): Promise<{ guests: number; bookings: number; folios: number }>   # already anonymised rows not counted
    deleteGuestAccounts(tx, propertyId, accountIds: string[]): Promise<number>
      # 1 UPDATE booking SET guest_account_id = NULL WHERE property_id AND guest_account_id IN accountIds  2 delete accounts
  data: guest, booking, reservation, folio, guest_account. Lock order: guest_account → reservation (by id) → folio (lockReservationFolios). Every statement property-scoped
  security: no PII in thrown errors or logs
  errors: notFound from matchGuests only; callers decide the rest
  acceptance: typecheck
  tests: E6
  callers: E3, E4, E7 (new file; no existing caller)
}

E7: {
  kind: contract + handler + route-adapter      # preview
  files: [src/lib/features/guests/get-erase-preview/contract.ts, src/lib/features/guests/get-erase-preview/handler.server.ts, src/routes/api/guests/erase-preview/+server.ts]
  depends_on: [E2]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export interface ErasePreviewView {
      guestIds: string[];                               // sorted
      accountIds: string[];                             // sorted, 0 or 1; non-empty = that account will be deleted
      stays: { guestId: string; guestName: string; confirmationCode: string; checkIn: string; checkOut: string; status: ReservationStatus }[];
      otherAccountStays: { confirmationCode: string; checkIn: string; checkOut: string; status: ReservationStatus }[];   // NO names
      keptAccount: boolean;
      blocked: 'LIVE_STAY' | 'OPEN_BALANCE' | null;     // LIVE_STAY wins
    }
    export const GetErasePreview = query<ErasePreviewView>()({ name: 'guests.erasePreview', path: '/api/guests/erase-preview', permission: 'guests.erase', input: z.object({ reservationId: id }) })
    export const getErasePreview: QueryHandler<typeof GetErasePreview>
    export const GET = staffQuery(GetErasePreview, getErasePreview)
  data:
    matchGuests → findBlockers; stays = reservations of the matched guests ordered by checkIn; no writes
    otherAccountStays = reservations on bookings of accountIds whose guest is NOT in guestIds (stay as they are, lose the account link)
    keptAccount = a booking of a matched guest belongs to a property account NOT in accountIds (that account stays)
  security: property scoped by actor.propertyId; returns no email, phone or ID data; otherAccountStays carries no guest name or id
  errors: notFound('Reservation')
  acceptance: typecheck; guestIds and accountIds equal what EraseGuest recomputes on unchanged data
  tests: E6
}

E3: {
  kind: contract + handler + route-adapter
  files: [src/lib/features/guests/erase-guest/contract.ts, src/lib/features/guests/erase-guest/handler.server.ts, src/routes/api/guests/erase/+server.ts]
  depends_on: [E2]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export const EraseGuest = command<{ reservationId: string; guests: number; accounts: number }>()({ name: 'guests.erase', path: '/api/guests/erase', permission: 'guests.erase', input: z.object({ reservationId: id, guestIds: z.array(id).min(1).max(500), accountIds: z.array(id).max(1) }) })
    export const eraseGuest: CommandHandler<typeof EraseGuest>
    export const POST = staffCommand(EraseGuest, eraseGuest)
  data:
    1 matchGuests → lockAccounts(accountIds)
    2 matchGuests AGAIN under the account lock (authoritative); guestIds differ from input.guestIds OR accountIds differ from
      input.accountIds (order ignored) OR from step 1 (not locked) → conflict
    3 lockErasable({ guestIds, accountIds }); any blockedGuests or blockedAccounts → conflict
    4 anonymiseGuests(guestIds) → deleteGuestAccounts(accountIds)
    target already anonymised → its set is itself, no account; result zeros
  security: property scoped; input ids are only compared, never used as the write set from outside the recomputed match; ack has ids and counts only
  errors:
    conflict('The matching records changed since the preview. Review the list and try again.')
    conflict('This guest has a current or upcoming stay. Check out or cancel it first.')
    conflict('This guest has an open folio balance. Settle it first.')
  acceptance: typecheck; all-or-nothing
  tests: E6
}

E4: {
  kind: ops
  files: [src/lib/server/maintenance/guest-retention.ts, src/lib/server/maintenance/retention-args.ts, src/lib/server/maintenance/retention-args.test.ts, scripts/anonymise-guests.ts, scripts/ops/anonymise-guests.sh, package.json, docker/migrate/Dockerfile]
  depends_on: [E2]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    CLI: anonymise-guests --months <1-600, required> [--property <slug>] [--apply]      # default = dry run
    runGuestRetention(db: DB, opts: { months: number; propertySlug?: string; apply: boolean; now: Date }): Promise<{ slug: string; cutoff: string; guests: number; blocked: number; accounts: number }[]>
    package.json: add to build:tools; script "pii:retention": "tsx scripts/anonymise-guests.ts"
    Dockerfile: header comment line with usage only (dist-tools already copied)
  data:
    per property, one transaction; cutoff = retentionCutoff(todayIn(timezone, now), months)
    "recent" reservation = check_out >= cutoff OR status LIVE
    protection set of G = the CONNECTED GROUP of G within the property, computed to a fixed point (union-find in memory is fine):
        nodes = guests and guest accounts; edges join records with the same lower(email) (guest↔guest, guest↔account, account↔account)
        and join an account to every guest on any of its bookings. Any chain counts, of any length.
        (no email and no booking link → G alone)
    candidate = not anonymised AND (G's latest check_out, else created_at date) < cutoff AND no recent reservation anywhere in the protection set
    dormant account = created before cutoff AND no guest_session with expires_at > now
        AND no recent reservation on any of its bookings AND none on any guest in its connected group
    the step-3 re-check recomputes the groups from fresh data
    apply order:
      0 look up the property's is_system user BEFORE selecting or writing anything; none → warn, skip the property
      1 select candidates + dormant accounts
      2 lockAccounts(dormant + linked accounts of candidates)
      3 RE-EVALUATE both under the lock; keep only rows that still qualify and were in step 1
      4 lockErasable({ guestIds: candidates, accountIds: dormant }) → skip blocked
      5 anonymiseGuests(eligible) → deleteGuestAccounts(dormant minus blockedAccounts)
    dry run: step 1 + findBlockers; no locks, no writes
    apply with any change → recordAudit 'guests.retention', actor = the step-0 system user, input { months, cutoff }, result counts
  security: cross-tenant only here; output = slugs and counts, errors through errorSummary; exit 0 ok / 1 fatal or bad args
  acceptance: dry run writes nothing; second --apply reports zeros
  tests: retention-args.test.ts; behaviour in E6
}

E5: {
  kind: slice-ui
  files: [src/lib/features/guests/erase-guest/EraseGuestButton.svelte, src/routes/(app)/reservations/[id]/+page.svelte]
  depends_on: [E3, E7]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    <EraseGuestButton reservationId name />     # dialog precedent: staff/reset-staff-password/ResetPasswordDialog.svelte
      click → ask(GetErasePreview, { reservationId }) → dialog:
        every stay (guest name, confirmation code, formatDate check-in/out, status)
        names differing from `name` (case-insensitive) visibly marked, with the line "Some names differ. Check that these are the same person."
        accountIds non-empty → "Their online account will be deleted."
        otherAccountStays non-empty → "Other stays booked with this account are not erased. They only lose their link to the account." + list (code, dates, status)
        keptAccount → "An online account under a different email booked some of these stays. That account is kept."
        blocked → reason text, confirm disabled
        "This cannot be undone." · Cancel / Erase
      Erase → createAction(EraseGuest, { invalidates: ['app:reservation', 'app:folio'] }) with { reservationId, guestIds: preview.guestIds, accountIds: preview.accountIds }
      CONFLICT → <ErrorNote>, reload the preview, require a new click
    shown when can(perms, 'guests.erase') && status not PENDING|CONFIRMED|CHECKED_IN && !isAnonymised(g); placed in the PageHeader actions
  acceptance: typecheck; hidden for Front desk; nothing is erased without the list having been shown; after erasing, header shows "Guest, Anonymised"; long lists scroll; fits 1263 px and 360 px
  tests: manual
}

E6: {
  kind: test
  files: [src/lib/server/guest-erasure.integration.test.ts, src/lib/server/access.integration.test.ts]
  depends_on: [E3, E4, E7, B1]
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:
    access: pin 'guests.erase': 'guests.erase' and 'guests.erasePreview': 'guests.erase'; contract count 74 → 76 (title + three assertions);
      permission count at access.integration.test.ts:171  24 → 25
    erase checked-out stay with charges + payment + ID doc: guest fields cleared; folio totals, balance, item and payment rows identical; non-invoiced payer anonymised; invoiced payer kept
    same email, two stays + online account: preview lists both (differing name included) and the account id; both anonymised, account and sessions gone, billing and notes cleared
    mismatch: new booking with the same email after the preview → erase with the old ids CONFLICT, nothing changed; foreign guest id in input → CONFLICT
    account mismatch: account registered with the target's email after the preview → CONFLICT, nothing changed
    account mismatch: existing account's email changed to the target's after the preview → CONFLICT, nothing changed
    account owns a booking with a different guest email: preview lists it in otherAccountStays without a name; erase succeeds, that booking's guest_account_id NULL, that guest NOT anonymised, no FK error
    same, that other booking has a live stay → preview blocked = LIVE_STAY, erase CONFLICT, nothing changed
    target's stay booked by an account under another email → keptAccount true; after erase that account still exists, the erased booking is unlinked
    refused for CONFIRMED, CHECKED_IN, PENDING, open balance; nothing changed
    exactly one audit row, holding no name or email; second call (fresh preview) returns zeros
    other property's guest with the same email untouched; FRONT_DESK → FORBIDDEN (preview and erase); foreign reservation → NOT_FOUND
    race: erase vs createBooking by that account → one of (erase CONFLICT, booking ok) / (erase ok, booking UNAUTHENTICATED); never another error
    retention: older anonymised, newer kept, blocked skipped, dormant account deleted, dry run writes nothing, audit row per property
    retention: same email with a 3-year-old stay and a recent stay → nothing anonymised, account keeps both bookings
    retention: old stay with contact x@ + recent booking by account x@ with contact y@ → nothing anonymised
    retention: account x@ booked a guest long ago with contact z@ + a recent stay under x@ → nothing anonymised, account kept
    retention: old guest sharing an account with a recent stay under another email → kept; guest with no email or account judged on own rows
    retention: account x@ booked contact z@ long ago + recent front-desk stay under z@, no recent x@ stay → account kept, bookings still linked, nothing anonymised
    retention: front-desk record z@ (old) + old online record z@ booked by account x@ + recent stay by x@ → nothing anonymised
    retention: dormant account with an unexpired guest_session is kept
    retention: property without a system user → nothing written there; other properties still processed
    retention race: --apply vs createBooking by a dormant account → booking ok and account kept, or booking UNAUTHENTICATED; never an FK error
  acceptance: both files pass; full suite green
}
```

---

## Waves (commit after each letter)

| Commit | Waves | Orchestrator steps before commit |
| --- | --- | --- |
| A `ci` | A1 | push (with user OK) and read the run |
| B `PR-14` | B1 → B2 | typecheck, full suite, docker |
| C `PR-26` | C1 → C2 → C3 | typecheck, full suite, docker |
| D `PR-25` | (D1, D4) → D3 → D2 | typecheck, full suite, docker |
| E `PR-22` | E1 → E2 → (E3, E4, E7) → (E5, E6) | typecheck, full suite, docker |

B, C, D are independent. E requires B1 and ships after B.

**Hot files:** `server/security/rate-limit.ts` → C1 · `server/cqrs/{errors,endpoint}.ts` → D2 · `server/domain/guest-erasure.ts` → E2 · `audit-labels.ts`, `permissions.ts` → E1 · `package.json` → E4 · `docker-compose.yml` → D4. Untouched: `schema.ts`, `enums.ts`, `audit/record.ts`, `testkit.ts`, `seed.ts`, `(app)/+layout.svelte`.

## Backward compatibility

- `createBooking`: new 409 only; contract unchanged; checkout shows it through the existing error display. Tests that book more than 3 times per account: see B2.
- `loginGuest` (callers: `book/[property]/account/+page.server.ts`, guest-account tests) and `account.changePassword`: new `RATE_LIMITED`; shapes unchanged.
- `toApiError` / `respond`: optional parameter added; callers listed in D2. Fake `RequestEvent`s without `locals.requestId` must keep working.
- `PERMISSION_KEYS` 24 → 25 (pins: `permissions.test.ts` in E1, `access.integration.test.ts:171` in E6), contracts 74 → 76 (E6). No stored data changes.

## Assumptions

- Lockout: no TOTP 2FA, no unlock button, a password reset does not clear a lock (wait 15 min). Anyone who knows an email can lock it for 15 min.
- Booking cap: no phone-number cap; front desk bookings unaffected. Someone using your email can fill your 3 slots; front desk can still book you.
- Retention runs only if someone schedules it (no scheduler, PR-05 open).
- Manual erase has no per-record opt-out: if the list shows a stranger (shared or placeholder email), staff cancel. A repeat guest who shares an email with others is kept by retention while any of them is recent.
- Anonymised booking lookup by code + "Guest" still shows dates, room and price, no personal data.
- A password reset, email confirmation or profile change racing an erasure of the same account may fail once; retry.
- Logins do not extend retention: an old account with no recent stay is deleted unless it signed in within the last 7 days (unexpired session).

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'
docker compose up -d --build
```

Manual per item:
- B: 4th pay-at-hotel booking on the checkout page shows the limit message.
- C: 11 wrong staff passwords → lock message; `docker compose restart app` clears it.
- D: `COMPOSE_PROFILES=mail SMTP_URL=smtp://mailpit:1025 MAIL_FROM=no-reply@pms.test APP_URL=http://localhost:8088 ALERT_EMAIL=ops@pms.test`; force a 500 (e.g. `docker compose stop db`, load a page) → one mail in Mailpit within a minute with source and request id; `x-request-id` matches the log line.
- E: on a checked-out reservation open the erase dialog (screenshot at 1263 px), erase; `docker compose run --rm migrate node anonymise-guests.mjs --months 24` (dry run), then `--apply`.

Close-out: readiness doc — PR-14 🟡 (captcha open), PR-26 ✅, PR-25 ✅ with deferrals noted, PR-22 ✅ with the cron caveat, PR-29 🟡 (E2E open); README (`ALERT_EMAIL`, retention cron line e.g. weekly `--months 24 --apply`, "logins do not extend retention: an old account with no recent stay is deleted unless signed in within 7 days", residue list, CI); `docs/ARCHITECTURE.md` decisions for Q3 and Q5; `pending-deploys.md`.
