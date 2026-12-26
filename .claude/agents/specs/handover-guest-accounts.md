# Handover — guest accounts: log in or sign up before booking

## Header

- **Scope:** user request 2026-12-26. Browse and hold without login; checkout and booking need a guest account (email + password, no social). SMTP from env for email confirmation + forgot password; Mailpit for dev/test. No booking-confirmation emails (PR-13 stays open). Touches PR-14, PR-22, PR-26; closes none. Previous plan: `handover-holds.md` (built, 440/440, uncommitted).
- **Baseline:** working tree as it is. Never restore from HEAD.
- **Migration:** `0011_guest_accounts` (no hand-written SQL).
- **New routes:** `/book/[property]/account`, `/account/reset`, `/account/verify`. **Nav:** "Log in" / "My account" on the booking layout.
- **New contract (1):** `bookingEngine.myBookings` `GET /api/public/my-bookings` (Q2). Access test 67 -> 68.
- **Audit labels:** none. **PII_KEYS:** none (passwords and tokens never pass through an executor, so never reach `recordAudit`).
- **Skills used:** brainstorming, writing-and-executing-plans.
- **Security-sensitive:** P2, P3, P4, P5, P6, P7, P10, P11.
- **Deps (approval required):** see Deps.

## Design (binding)

DECISION: where auth runs
- A. SvelteKit form actions (like staff `/login`) calling `server/auth/guest-account.ts`. Built-in origin CSRF check, sets cookies.
- B. CQRS commands. Needs new cookie-setting adapters; emails and tokens would hit the audit path.
- RECOMMEND: A.

DECISION: enforcement
- A. `account` passed into public executor ctx; `createBooking` throws `unauthenticated()` without one.
- B. Guard in the route adapter. Bypassed by any other executor caller.
- RECOMMEND: A.

DECISION: mail delivery
- A. Send after commit, fire-and-forget; guest retries with "resend" / "forgot password".
- B. Outbox + worker. No scheduler exists (PR-05) and the raw token would be stored at rest.
- RECOMMEND: A.

DECISION: account scope
- A. Per property (`unique(property_id, email)`), matches tenant isolation.
- B. Global across hotels. Mixes tenants.
- RECOMMEND: A.

Rules:

| Topic | Rule |
| --- | --- |
| Public without login | hotel, search, calendar, hold, confirmation lookup ("Find my booking"), photos |
| Needs guest session | `bookingEngine.book`, `bookingEngine.myBookings`, checkout page |
| Staff vs guest | Separate tables, cookie (`pms_guest`), `locals.guestAccount`. Neither token resolves as the other. No permission keys |
| Cookie | httpOnly, SameSite=Lax, `secure` when https, `path: cookiePath(appBase())`, 7 days fixed. One per browser: logging in at hotel B signs out hotel A (`shortcut:` comment) |
| Own bookings | `booking.guest_account_id` set only at signed-in booking. Never matched by email |
| Guest contact | Prefilled from account, editable (booking for someone else) |
| Replay | `requestHash = sha256(JSON.stringify([accountId, input]))`. Auth check runs before hold replay. Session lost after a lost response: log in, checkout's hold call returns `bookedCode` (unchanged) |
| Hold | Untouched by login; timer never extended; shown on the account page |
| Passwords | `hashPassword` / `verifyPassword` reused; 8-200 chars; dummy-hash timing equaliser on unknown email |
| Tokens | 32 random bytes; SHA-256 stored; VERIFY 24 h, RESET 1 h; single use by `DELETE ... RETURNING`; a new request replaces the old one |
| Links | Built from `APP_URL` only, never Host. Token in the URL fragment (`#t=`), so not in access logs. GET never consumes; the guest presses a button (mail scanners) |
| Reset | Sets password, marks email verified, deletes all the account's sessions and tokens. No auto-login |
| Enumeration | Login: `Invalid email or password.` Forgot: always the same answer, work not awaited. Signup says the email exists (Q3) |
| Rate limits (per IP) | signup 5/10 min · login 10/5 min · forgot 5/10 min · token submit 10/5 min. Plus mail per address 3/hour (silently dropped) |
| CSRF | Form actions: SvelteKit origin check (default). JSON API: needs `application/json`. SameSite=Lax. No token added |
| Mail off (`SMTP_URL`, `MAIL_FROM`, `APP_URL` not all set and valid) | Signup, login, booking work. No tokens created, no verify banner, "Forgot password?" hidden, reset page says `Password reset is not available online. Please contact the hotel.` |
| Mail content | Plain text, fixed wording + hotel name + link. No guest-typed text (stops phishing through our sender) |
| Logging | Never log form data, tokens or links. Mail failure logs `e.code` only |

## Packages

```
P1: {
  kind: migration
  files: [src/lib/server/db/schema.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export const guestAccount = pgTable('guest_account'):
      id pk() · propertyId → property.id notNull · email text notNull · firstName · lastName · passwordHash text notNull ·
      emailVerifiedAt timestamptz null · createdAt
      uniqueIndex guest_account_property_email_uq (propertyId, email); check guest_account_email_lower: email = lower(email)
    export const guestSession = pgTable('guest_session'): id text pk (sha256) · accountId → guestAccount.id onDelete cascade notNull · expiresAt · createdAt
      index guest_session_account_idx (accountId)
    export const guestToken = pgTable('guest_token'): id text pk (sha256) · accountId → guestAccount.id onDelete cascade notNull ·
      purpose text notNull · expiresAt · createdAt
      check guest_token_purpose_ck: purpose IN ('VERIFY','RESET'); index guest_token_account_idx (accountId)
    booking add: guestAccountId uuid 'guest_account_id' → guestAccount.id (nullable); index booking_guest_account_idx
  data: existing bookings keep NULL. Declare guestAccount before booking.
  acceptance: typecheck; generated SQL has 3 tables, 1 column, checks, indexes; no change to other tables
  tests: P13
}

P2: {
  kind: ops                      # one concern: SMTP transport + config
  files: [src/lib/server/mail.ts, src/lib/server/mail.test.ts, src/lib/server/config.ts, docker-compose.yml, .env.example]
  depends_on: []                 # needs nodemailer installed (orchestrator)
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    mail.ts:
      export type Mailer = (m: { to: string; subject: string; text: string }) => Promise<void>
      export interface GuestMail { send: Mailer; appUrl: string }
      export function mailSettings(env: Record<string, string | undefined>): { url: string; from: string; appUrl: string } | null
        # all of SMTP_URL, MAIL_FROM, APP_URL; APP_URL http(s), trailing slash stripped (it includes any BASE_PATH)
      export function smtpMailer(url: string, from: string): Mailer      # nodemailer.createTransport(url)
    config.ts: export function guestMail(): GuestMail | null            # memoized; partly set or bad APP_URL → one console.warn (variable names only), null
    compose:
      mailpit: image axllent/mailpit:v1.35.1 · profiles: ['mail'] · ports: ['127.0.0.1:8025:8025'] · restart: unless-stopped
      app.environment add: SMTP_URL: ${SMTP_URL:-} · MAIL_FROM: ${MAIL_FROM:-} · APP_URL: ${APP_URL:-}
    .env.example: the three variables empty; commented dev values COMPOSE_PROFILES=mail, SMTP_URL=smtp://mailpit:1025,
      MAIL_FROM=no-reply@pms.test, APP_URL=http://localhost:8088; production note: smtps:// or ?requireTLS=true
  security: SMTP_URL holds credentials: never log it
  acceptance: without the variables the stack boots and behaves as mail off; default `up` starts no mailpit
  tests: mail.test.ts: missing each variable → null; non-http APP_URL → null; trailing slash stripped
}

P3: {
  kind: domain-kernel            # guest sessions
  files: [src/lib/server/auth/session.ts, src/lib/server/auth/guest-session.ts]
  depends_on: [P1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    session.ts: export the existing hashToken; export const newToken = () => randomBytes(32).toString('base64url'); createSession uses it (behaviour unchanged)
    guest-session.ts:
      export const GUEST_COOKIE = 'pms_guest'; export const GUEST_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
      export interface GuestAccount { accountId; propertyId; propertySlug; firstName; lastName; email: string; emailVerified: boolean }
      createGuestSession(db: Executor, accountId: string, now = new Date()): Promise<string>      # token; deletes expired rows
      resolveGuestSession(db: DB, token: string | undefined, now = new Date()): Promise<GuestAccount | null>   # token <= 128 chars, unexpired, join account + property
      revokeGuestSession(db: DB, token: string): Promise<void>
  acceptance: typecheck; staff tests unchanged
  tests: P13
}

P4: {
  kind: domain-kernel            # account flows
  files: [src/lib/server/auth/guest-account.ts]
  depends_on: [P2, P3]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:                    # raw input is Zod-parsed here via parseInput (cqrs/execute); email trimmed + lower-cased
    registerGuest(db: DB, raw: { property, firstName, lastName, email, password }, now?): Promise<{ token: string; accountId: string }>
    loginGuest(db: DB, raw: { property, email, password }, now?): Promise<{ token: string }>
    sendVerification(db: DB, accountId: string, mail: GuestMail, now?): Promise<void>            # no-op when already verified
    requestPasswordReset(db: DB, raw: { property, email }, mail: GuestMail, now?): Promise<void>  # unknown email → no-op
    resetPassword(db: DB, raw: { token, password }, now?): Promise<void>
    verifyEmail(db: DB, raw: { token }, now?): Promise<void>
  data:
    - firstName / lastName like guestInput (1-60); password z.string().min(8).max(PASSWORD_MAX_LENGTH), not trimmed
    - register: one tx: insert onConflictDoNothing on (propertyId, email) → no row = conflict; then session
    - login: verifyPassword outside the tx; then tx: select account FOR SHARE, password_hash unchanged, else same invalid; createGuestSession
    - reset: one tx: DELETE token (RESET, unexpired) RETURNING → update account (emailVerifiedAt = coalesce) → delete its sessions and tokens
    - links: `${appUrl}/book/${slug}/account/verify#t=${token}` and `.../account/reset#t=${token}`
    - reuse loadPropertyBySlug
  errors:
    conflict('An account with this email already exists — log in instead.')
    invalid('Invalid email or password.') · invalid('This link is invalid or has expired') · notFound('Property')
  acceptance: rules table rows Passwords, Tokens, Links, Reset, Mail content
  tests: P13
}

P5: {
  kind: domain-kernel            # CQRS + request wiring
  files: [src/lib/server/cqrs/execute.ts, src/lib/server/cqrs/endpoint.ts, src/hooks.server.ts, src/app.d.ts, src/routes/book/[property]/+layout.server.ts]
  depends_on: [P3]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    PublicQueryCtx, PublicCommandCtx add: account?: GuestAccount | null | undefined
    executePublicQuery / executePublicCommand ctx accept account? and pass it through
    publicQuery / publicCommand pass account: event.locals?.guestAccount      # endpoint.test.ts builds events without locals
    App.Locals add: guestAccount: GuestAccount | null
    hooks: resolve only when the GUEST_COOKIE is present
    layout.server.ts: load → { account: locals.guestAccount?.propertySlug === params.property ? { firstName, lastName, email, emailVerified } : null }
  security: no ids or hashes in page data; staff executors and locals.actor untouched
  acceptance: typecheck; endpoint.test.ts passes unmodified
}

P6: {
  kind: handler
  files: [src/lib/features/booking-engine/create-booking/handler.server.ts]
  depends_on: [P1, P5]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    after loadPropertyBySlug, before lockHold: if (account?.propertyId !== p.id) throw unauthenticated()
    requestHash per rules table; booking insert adds guestAccountId
  data: lock order unchanged
  errors: DomainError UNAUTHENTICATED 'Sign in required' (401)
  acceptance: no session or another property's account → 401, nothing written, no replay ack
  tests: P13, P14
}

P7: {
  kind: contract + handler + route-adapter
  files: [src/lib/features/booking-engine/get-my-bookings/contract.ts, src/lib/features/booking-engine/get-my-bookings/handler.server.ts, src/routes/api/public/my-bookings/+server.ts]
  depends_on: [P1, P5]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export interface MyBookings { currency: string; bookings: { confirmationCode: string; checkIn: string; checkOut: string; totalCents: number; rooms: { roomTypeName: string; status: ReservationStatus }[] }[] }
    export const GetMyBookings = query<MyBookings>()({ name: 'bookingEngine.myBookings', path: '/api/public/my-bookings', permission: 'public', input: { property: slug regex } })
    export const GET = publicQuery(GetMyBookings, getMyBookings, { rate: { limit: 30, windowMs: 60_000 } })
  data: booking.propertyId + guestAccountId = account; newest 20; total = sum reservation.quotedTotalCents (as get-confirmation)
  errors: unauthenticated() as P6
  acceptance: only the signed-in account's bookings; same-email anonymous or front-desk bookings never listed
  tests: P13
}

P8: {
  kind: test                     # fixture only
  files: [src/lib/server/testkit.ts]
  depends_on: [P1, P3]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures: Fixture add: account: GuestAccount        # makeProperty inserts one guest_account (passwordHash 'x', random email)
  acceptance: typecheck; existing callers of makeProperty unaffected
}

P9: {
  kind: ops
  files: [src/lib/server/maintenance/reset-operational-data.ts]
  depends_on: [P1]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures: ResetCounts add guestAccounts; SCOPES entry { table: 'guest_account', where: property_id } AFTER bookings; add to LOCKED_TABLES and COUNT_KEYS
  data: sessions and tokens go by cascade (Q4)
  acceptance: reset test passes (P14)
}

P10: {
  kind: page-load + slice-ui     # account page
  files: [
    src/routes/book/[property]/account/+page.server.ts, src/routes/book/[property]/account/+page.ts,
    src/routes/book/[property]/account/+page.svelte
  ]
  depends_on: [P2, P4, P5, P7]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    server: load → { mailEnabled: guestMail() !== null }; actions signup, login, logout, resend (rate limits per rules table)
      signup/login: set cookie; redirect 303 appPath(next === 'checkout' ? stepPath(slug,'checkout') : `/book/${slug}/account`)
      DomainError → fail(status, { action, message, email }); never echo the password
      signup with mail on: void sendVerification(...).catch(log code); resend: same, session required
      logout: revokeGuestSession + cookies.delete(GUEST_COOKIE, { path })
    page.ts: { ...data, next: 'checkout' | null, hotel (GetHotel), mine: signed in ? ask(GetMyBookings) ok data : null }; depends('app:my-bookings')
  rules:
    - every form uses:enhance (layout has ssr = false); hidden `next`; no other redirect target accepted
    - signed out: "Log in" and "Create account" side by side (stacked on mobile); "Forgot password?" only when mailEnabled
    - signed in: name, email, "Confirm your email" + Resend (mailEnabled && !emailVerified), My bookings (empty state), "Continue to checkout" when next, Log out
    - logout enhance: clearDraft(slug) and clearDone(slug) (P12) — shared computers
    - hold: draft has holdId, dates and rooms → holdCart on mount, <HoldTimer>, onrefresh = same; bookedCode → confirmation?code=…&booked=1;
      409 → "Your rooms are no longer held. Choose them again on the hotel page."
  errors: role="alert" message as on staff login; ErrorNote for hold errors
  acceptance: autocomplete given-name, family-name, email, current-password, new-password; labelled; fits 390 px and 1263 px
  tests: manual
}

P11: {
  kind: slice-ui                 # link landing pages
  files: [
    src/routes/book/[property]/account/reset/+page.server.ts, src/routes/book/[property]/account/reset/+page.svelte,
    src/routes/book/[property]/account/verify/+page.server.ts, src/routes/book/[property]/account/verify/+page.svelte
  ]
  depends_on: [P2, P4, P5]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    reset actions: request (void requestPasswordReset(...).catch(log code); always "If an account exists for that email, we sent a link."), confirm (resetPassword → message + link to account page)
    verify actions: default → verifyEmail
  rules: token read from location.hash in onMount into a hidden input; no hash on reset → request form; mail off → the fixed sentence, no form; use:enhance
  errors: 'This link is invalid or has expired'; rate limit → 429 message
  acceptance: opening a link consumes nothing; button press does
  tests: P13 (flows); manual with Mailpit
}

P12: {
  kind: slice-ui                 # checkout gate
  files: [
    src/routes/book/[property]/checkout/+page.ts, src/routes/book/[property]/checkout/+page.svelte,
    src/routes/book/[property]/+layout.svelte, src/lib/features/booking-engine/wizard.ts
  ]
  depends_on: [P5]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures: export function clearDone(slug: string): void
  rules:
    - +page.ts: keep the missingStep redirect first; then (await parent()).account null → redirect 307 appPath(`/book/${slug}/account?next=checkout`)
      (hotel "Continue" needs no change)
    - +page.svelte: draft.guest.firstName / lastName / email ||= account values
    - CreateBooking error code UNAUTHENTICATED → goto(account?next=checkout, { invalidateAll: true }) before other branches; draft and hold stay
    - layout: third nav link "Log in" or "My account" (data.account), href appPath(`${base}/account`)
  acceptance: signed out, Continue lands on account page; after login checkout opens with name + email filled and the same countdown
  tests: manual
}

P13: {
  kind: test
  files: [src/lib/server/guest-account.integration.test.ts]
  depends_on: [P4, P6, P7, P8]        # 0011 applied to the test DB
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  notes: fake Mailer captures messages (no SMTP, no DB mocks); take the token from the link
  tests:
    - register: scrypt hash stored, email lower-cased, session id != token; duplicate (also concurrent) → one account, CONFLICT
    - login: wrong password and unknown email → same VALIDATION message; other property's account not usable
    - isolation: guest token → resolveSession null; staff token → resolveGuestSession null; expired session → null
    - tokens: hashed at rest; second use, expired, superseded, wrong purpose → invalid; concurrent reset → one wins
    - reset: old password fails, new works, earlier sessions dead, emailVerified true; unknown email sends nothing
    - mail: link starts with appUrl; body has no guest-typed name; verifyEmail sets emailVerifiedAt
    - book: no account → UNAUTHENTICATED, no rows; other property's account → same; success sets guest_account_id;
      replay same account → replayed; same holdId other account → CONFLICT with bookedCode; unverified account can book (Q1)
    - myBookings: only own; a same-email front-desk booking and another account's booking absent; no account → UNAUTHENTICATED
    - no audit_event contains the password or a token
  acceptance: file passes
}

P14: {
  kind: test                     # mechanical: existing callers
  files: [
    src/lib/server/audit.integration.test.ts, src/lib/server/booking-calendar.integration.test.ts,
    src/lib/server/booking-hold.integration.test.ts, src/lib/server/booking-wizard.integration.test.ts,
    src/lib/server/pms.integration.test.ts, src/lib/server/pricing.integration.test.ts,
    src/lib/server/reset-operational-data.integration.test.ts, src/lib/server/access.integration.test.ts
  ]
  depends_on: [P6, P7, P8, P9]
  model: haiku
  skills: [writing-and-executing-plans, slice-integration-testing, verification-before-completion]
  rules:
    - every executePublicCommand(CreateBooking, …) ctx gets account: f.account (one per fixture, so replay tests keep matching)
    - reset test: COUNT_KEYS + opScope add guestAccounts: ['guest_account', `property_id = '${p}'`]
    - access: 68 (both places), public list + EXPECTED 'bookingEngine.myBookings': P
    - no other assertion changes
  acceptance: full suite green
}
```

## Waves

| Wave | Packages | Orchestrator steps before it |
| --- | --- | --- |
| 1 | P1, P2 | `npm install -D -E nodemailer@<approved>` |
| 2 | P3, P9 | `drizzle-kit generate --name=guest_accounts`, check SQL, migrate test DB |
| 3 | P4, P5, P8 | — |
| 4 | P6, P7, P11, P12 | — |
| 5 | P10, P13, P14 | — |

P10's logout calls `clearDone` (P12, wave 4).

**Hot-files:** `schema.ts` P1 · `config.ts`, compose P2 · `cqrs/*` P5 · `testkit.ts` P8 · `access.integration.test.ts` P14 · `package.json` orchestrator. Untouched: `enums.ts`, `server/domain/*`, `audit/record.ts`, `audit-labels.ts`, `(app)/+layout.svelte`, `seed.ts`, nginx.

## Backward compatibility

- `POST /api/public/bookings` now returns 401 without a guest session. Callers: checkout page, 7 test files (P14). No scripts or seed (`seed-demo` uses `createReservation`).
- `account` ctx field is optional: other public handlers and the OTA webhook unaffected.
- A hold booked before deploy and replayed after gets 409 with `bookedCode` (hash now includes the account) → confirmation page. Harmless.
- `ResetCounts.guestAccounts` new: only producer/consumer is the reset module and its test. `seed.ts`, bootstrap unchanged.

## Questions (ask once; recommendations are what is planned)

- **Q1 Must email be confirmed before booking?** **Recommend no.** Production SMTP is not set up, the hold countdown would run while the guest waits for mail, and accounts never show bookings by email match. Cost: someone can sign up with another person's address; the owner takes it back with "forgot password". "Yes" adds a check in P6 (only when mail is on) and a waiting screen.
- **Q2 "My bookings" list?** **Recommend yes, minimal:** read-only list on the account page (code, dates, rooms, total, status). Without it an account shows nothing. "No" drops P7 and the list in P10.
- **Q3 Sign-up says "account already exists"** — this reveals who has an account (rate limited). **Recommend accept:** hiding it requires confirm-before-login, which needs working mail.
- **Q4 Go-live data reset also deletes guest accounts?** **Recommend yes** (test accounts and their personal data should not survive).

## Assumptions

- Accounts are per hotel. Password minimum 8 (staff stays 12). Session 7 days.
- "Email confirmation" means confirming the account address, not a booking-confirmation email.
- Mail off: a guest who forgets the password cannot recover it until SMTP is set (no staff reset tool). They can still book with another email.
- Guest logins and sign-ups are not audited (anonymous flood of an append-only table, and PII in it).
- Logout leaves the current hold to expire by itself.
- Not included: CAPTCHA, per-account lockout (PR-26), changing password / profile while signed in, account deletion (PR-22), nginx limit on the account pages (app limiter only).

## Deps (approval required)

| Item | Version | Where |
| --- | --- | --- |
| `nodemailer` | `11.1.0` | devDependency, exact (bundled by adapter-node). Ships its own types; no `@types/nodemailer` |
| `axllent/mailpit` image | `v1.35.1` | compose profile `mail`, dev/test only |

Versions come from web search on 2026-12-26 and were not confirmed against the registries. Before install: `npm view nodemailer time --json`, `npm audit`; check the Mailpit tag exists.

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
node22 'npm install -D -E nodemailer@11.1.0'                 # after approval
node22 'npx drizzle-kit generate --name=guest_accounts'      # after wave 1
node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'
COMPOSE_PROFILES=mail SMTP_URL=smtp://mailpit:1025 MAIL_FROM=no-reply@pms.test APP_URL=http://localhost:8088 docker compose up -d --build
```

Manual, `http://localhost:8088` (mail: `http://127.0.0.1:8025`):
- Signed out: pick room → Continue → account page with countdown → sign up → checkout prefilled, countdown not reset → book → listed under My account.
- Confirm-email and reset links from Mailpit work once (proves nodemailer survived bundling).
- Delete the `pms_guest` cookie on checkout → Confirm → account page → log in → data intact.
- Log out → checkout redirects; draft cleared. "Find my booking" works signed out.
- `docker compose up -d` without the SMTP variables: sign up and book; no "Forgot password?".
- Staff login still works; guest cookie cannot open `/`.
- Screenshots of account and checkout at 1263 px and 390 px.

Close-out (orchestrator): README (SMTP, APP_URL, Mailpit); PROJECT_CONTEXT §3/§5 (guest auth, booking needs account); `docs/ARCHITECTURE.md` decisions; PR-13 / PR-14 / PR-22 notes; `pending-deploys.md` (0011, SMTP env, BASE_PATH in APP_URL); Obsidian log.

## Design-review amendments (binding; override anything above that conflicts)

- **A1 (P4, P13):** `sendVerification` and `requestPasswordReset` check `rateLimit(\`guest-mail:${accountId}\`, 3, 3_600_000)` (server/security/rate-limit) after finding the account and BEFORE deleting/creating any token; over the limit → return silently (the earlier link stays valid). Test: the 4th reset request within an hour sends nothing and the 3rd link still works.
- **A2 (P1, P4):** replace `guest_token_account_idx` with `uniqueIndex('guest_token_account_purpose_uq')` on (accountId, purpose); issue a token with `insert … onConflictDoUpdate` on that target, setting id and expiresAt.
- **A3 (P14):** `pms.integration.test.ts` has its own `fixture()` (no makeProperty): add `account: GuestAccount` to its Fixture and insert one `guest_account` row there; other callers use testkit `f.account` of the property being booked.
- **A4 (P10, P11):** rate-limit buckets are `guest-signup:`, `guest-login:`, `guest-forgot:`, `guest-token:`, `guest-resend:` + client address (never staff `login:`). `resend` also requires `locals.guestAccount.propertySlug === params.property`.
- **A5 (P10, P11):** wrap form action bodies: a non-DomainError → `console.error('[guest-account] failed', pg code or e.name only)` and `fail(500, { message: 'Something went wrong. Try again.' })`; never rethrow or log form data. SvelteKit redirects must still pass through.

- **A1 revised (security review):** the mail cap is per purpose: `guest-mail:${purpose}:${accountId}`, 3/hour each.
