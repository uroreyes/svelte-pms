# Handover — Sub-path deployment (`BASE_PATH`, staging at `/svelte-pms`)

## Header

- **Scope:** make the app deployable under a URL sub-path. Staging: `https://app.flowstackdigital.xyz/svelte-pms` (host nginx + TLS → adapter-node on `127.0.0.1:<port>`, `proxy_pass` without URI, prefix kept). Local dev (`:5173`) and Docker stack (`:8088`) stay at root with **no config change**.
- **Backlog item:** none (not a PR-xx item; does **not** close PR-01). Acceptance criteria below are derived from the request.
- **Classification:** not SIMPLE — 28 modified + 6 new source files, build config, auth cookie, shared client bus (`shared/cqrs/client.ts` hot file). No schema, no kernel (`server/domain/*`), no new slice.
- **User decisions (settled, not re-asked):** sub-path over subdomain; path `/svelte-pms`.
- **Migrations planned:** none. **New routes / pages / nav changes:** none (nav item count and labels unchanged → 1263 px fit unaffected). **Audit labels:** none (no new command). **PII_KEYS additions:** none.
- **Skills used:** writing-and-executing-plans (writing mode). brainstorming not needed (requirements settled; design choices below are technical, recorded as Decisions).
- **Security-sensitive packages:** P4 (session cookie path, auth redirects), P3 (every API request URL), P10 (reverse-proxy headers, rate limits, service hardening).

### Evidence gathered (what does / does not need changing)

| Area | Finding | Evidence |
| --- | --- | --- |
| `hooks.server.ts` | No pathname matching at all → **no change** | `src/hooks.server.ts:5-15` |
| Must-change-password gate | Page gate uses `route.id` (base-free); API gate is permission-based | `src/routes/(app)/+layout.server.ts:9` · `src/lib/server/cqrs/execute.ts:65` |
| Rate limits | Keyed by bucket name + client IP, never by path | `src/lib/server/cqrs/endpoint.ts:58-62` · `src/routes/login/+page.server.ts:20` |
| CSRF | SvelteKit built-in origin check (origin-based, base-independent); commands require `application/json` | `src/lib/server/cqrs/endpoint.ts:36` |
| CSP | All directives are `'self'` / `'none'` (origin-level) → **no change** | `svelte.config.js:9-22` |
| API URLs | Only two places build a request URL from `contract.path` | `src/lib/shared/cqrs/client.ts:45,54` (61 contracts stay untouched) |
| Server-built absolute URLs | None. Only read-model path: `exportPath` (base-less, UI prefixes it) | `src/lib/features/channels/get-channels/handler.server.ts:50` |
| `url.origin` usage | Channels page only | `src/routes/(app)/channels/+page.svelte:64,115` |
| Pathname comparisons (UI) | 3 layouts | `(app)/+layout.svelte:8` · `(app)/setup/+layout.svelte:18` · `(app)/reports/+layout.svelte:16-17` |
| Relative navigations (`goto('?…')`, `href="?new=1"`, `<form method="POST">` without action) | Resolve against the current URL → **no change** | e.g. `(app)/tape-chart/+page.svelte:20`, `login/+page.svelte:9` |
| Docker | `docker/app/Dockerfile`, `docker/migrate/Dockerfile` copy `svelte.config.js` **and** `src/` before `svelte-kit sync` → importing a `src/` module from `svelte.config.js` is safe; no build arg → base `''` | `docker/app/Dockerfile:16-19` · `docker/migrate/Dockerfile:29-32` |
| Tests / scripts | Nothing imports `shared/cqrs/client` or `$app/*` outside routes and `.svelte` files; `nav.test.ts` only imports `nav.ts` (unchanged) | grep `shared/cqrs/client`, `\$app/` |

### Decisions

```
DECISION 1: How the base reaches runtime code
OPTIONS:  A. `resolve()` / `base` from `$app/paths` at every call site — typed route ids, but dynamic strings (`homePath()`, tab hrefs, `contract.path`) and query strings fight the types; ~45 call sites each import a Kit API
          B. One project module `src/lib/shared/paths.ts` (`appBase` / `appPath` / `routePath`), the ONLY importer of `$app/paths`; pure join/strip logic in `shared/domain/base-path` (unit-tested)
RECOMMEND: B — one seam, plain strings, pure rules testable without Kit, one file to touch on a Kit major upgrade (`base` is deprecated since 2.26 and removed in the v3 pre-release; `resolve` is the forward-compatible API).

DECISION 2: `kit.paths.relative`
CONTEXT:  default `true` makes `base` / `resolve()` return page-relative values (`.`, `..`) during SSR. We compare against `page.url.pathname` and render full URLs (webhook, iCal) → a relative base produces wrong active tabs and broken displayed URLs in SSR HTML.
RECOMMEND: set `paths.relative: false` — base is the same absolute string on server and client. Side effect at root: asset URLs become `/_app/…` instead of `./_app/…`; `docker/nginx/default.conf` `location /_app/immutable/` still matches.

DECISION 3: Validator file type
CONTEXT:  `svelte.config.js` is loaded by plain Node and cannot import `.ts`.
RECOMMEND: `src/lib/shared/domain/base-path.js` with JSDoc types (`allowJs` + `checkJs` already on in `tsconfig.json`) — one implementation shared by build config, runtime and tests. Documented exception to "TypeScript only".

DECISION 4: Session cookie path
RECOMMEND: `Path=<base>` (`/` when base is empty). The host serves other apps on the same origin; `Path=/` would send the staff session token to every sibling app's backend/logs. Login `set` and logout `delete` must use the identical path. `secure` logic unchanged.

DECISION 5: Build-time source of BASE_PATH
RECOMMEND: real environment variable only (`BASE_PATH=/svelte-pms npm run build`). `.env` is NOT read by `svelte.config.js`, so a stray `.env` line can never move local dev or the Docker stack off root. Not needed at runtime (baked in).
```

---

## Packages

```
P1: {
  kind: domain-kernel            # pure rule, shared/domain
  files: [src/lib/shared/domain/base-path.js, src/lib/shared/domain/base-path.test.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    # plain JS + JSDoc (checkJs strict: every param/return annotated, no implicit any). No imports. No `process`, no `$app/*`.
    export function parseBasePath(raw)   # @param {string | undefined} raw  @returns {'' | `/${string}`}
    export function withBase(base, path) # @param {string} base @param {string} path @returns {string}
    export function stripBase(base, pathname) # @param {string} base @param {string} pathname @returns {string}
    export function cookiePath(base)     # @param {string} base @returns {string}
  rules:
    parseBasePath: trim; undefined / '' → ''; otherwise must match /^(\/[A-Za-z0-9][A-Za-z0-9._-]*)+$/ and is returned unchanged.
    withBase: returns base + path; path may carry ?query / #hash; NOT idempotent (never pass an already-prefixed value).
    stripBase: base === '' → pathname; pathname === base or starts with base + '/' → pathname.slice(base.length) || '/'; anything else → pathname unchanged.
    cookiePath: base || '/'.
  data: none
  security: validator rejects `..`, `//`, schemes, whitespace, trailing slash — base can never point outside a plain path prefix
  errors:   # plain Error (build-time / programming errors, not DomainError)
    parseBasePath → throw new Error(`BASE_PATH must be empty or "/segment" without a trailing slash (e.g. /svelte-pms) — got "${raw}"`)
    withBase      → throw new Error(`withBase: path must start with "/" — got "${path}"`)
  acceptance:
    - parseBasePath(undefined) === '' · parseBasePath('') === '' · parseBasePath('  ') === ''
    - parseBasePath('/svelte-pms') === '/svelte-pms' · parseBasePath(' /svelte-pms ') === '/svelte-pms' · parseBasePath('/a/b') === '/a/b'
    - throws (message contains 'BASE_PATH must be') for: 'svelte-pms', '/svelte-pms/', '/', '//x', '/a//b', '/a b', '/..', '/a/../b', '/.hidden', 'https://x', '/a?b', '/a#b'
    - withBase('', '/') === '/' · withBase('', '/reservations') === '/reservations'
    - withBase('/svelte-pms', '/') === '/svelte-pms/' · withBase('/svelte-pms', '/api/folio/ledger') === '/svelte-pms/api/folio/ledger' · withBase('/svelte-pms', '/reservations?new=1') === '/svelte-pms/reservations?new=1'
    - withBase('/svelte-pms', 'reservations') throws · withBase('', '?x=1') throws
    - stripBase('', '/reservations') === '/reservations' · stripBase('/svelte-pms', '/svelte-pms') === '/' · stripBase('/svelte-pms', '/svelte-pms/') === '/' · stripBase('/svelte-pms', '/svelte-pms/reports/audit') === '/reports/audit'
    - stripBase('/svelte-pms', '/svelte-pmsx/y') === '/svelte-pmsx/y' · stripBase('/svelte-pms', '/other') === '/other'
    - cookiePath('') === '/' · cookiePath('/svelte-pms') === '/svelte-pms'
    - typecheck 0 errors (file is covered by checkJs)
  tests: src/lib/shared/domain/base-path.test.ts — one `it` per acceptance bullet group (import from './base-path.js')
}

P2: {
  kind: ops                      # build config
  files: [svelte.config.js]
  depends_on: [P1]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    import { parseBasePath } from './src/lib/shared/domain/base-path.js';
    kit.paths = { base: parseBasePath(process.env.BASE_PATH), relative: false }
    # one comment line above: build-time only, baked into the build; not read from .env; staging builds with BASE_PATH=/svelte-pms
    # adapter, preprocess and the whole `csp` block stay byte-identical
  data: none
  security: CSP unchanged; invalid BASE_PATH fails the build instead of producing a half-working app
  errors: P1 parseBasePath error propagates → `vite build` / `vite dev` / `vitest` exit non-zero
  acceptance:
    - BASE_PATH unset → `kit.paths.base === ''` (typecheck + `npx vitest run src/lib/shared/ui/nav.test.ts` still pass)
    - `BASE_PATH=svelte-pms/ npx vite build` exits non-zero and prints `BASE_PATH must be` (orchestrator, Verification step 6)
    - `csp` object unchanged
  tests: none of its own (covered by P1 unit test + Verification steps 5–6)
}

P3: {
  kind: contract                 # shared client bus (cqrs hot file) + runtime path seam
  files: [src/lib/shared/paths.ts, src/lib/shared/cqrs/client.ts]
  depends_on: [P1]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    # src/lib/shared/paths.ts — NEW, isomorphic, the only module allowed to import `$app/paths`
    import { resolve } from '$app/paths';
    import { stripBase, withBase } from '$lib/shared/domain/base-path';
    export function appBase(): string                    // '' or '/svelte-pms' — resolve('/').slice(0, -1); evaluated per call, never cached at module level
    export function appPath(path: string): string        // withBase(appBase(), path) — for href / action / goto / redirect / fetch / displayed URLs
    export function routePath(pathname: string): string  // stripBase(appBase(), pathname) — for comparing page.url.pathname with route paths
    # src/lib/shared/cqrs/client.ts
    send(...) → request(f, appPath(contract.path), …)
    ask(...)  → const url = appPath(contract.path); request(f, qs ? `${url}?${qs}` : url, …)
    # exported signatures of send / ask / askOrThrow / toSearchParams unchanged
  data: none
  security: same-origin requests only (prefix is a validated path, never a host); no change to headers / credentials
  errors: none new
  callers (impact: none — signatures unchanged, contract.path stays base-less):
    ask/askOrThrow/send in src/routes/(app)/**/+page.ts, (app)/setup/+layout.ts, (app)/pos/+page.svelte, book/[property]/+page.svelte, book/[property]/confirmation/+page.svelte, features/reservations/create-reservation/NewReservationForm.svelte, shared/ui/action.svelte.ts (createAction → every slice form)
  acceptance:
    - `contract.path` appears in client.ts only as an argument of `appPath(`
    - `from '$app/paths'` appears in exactly one file under src/: src/lib/shared/paths.ts
    - typecheck 0 errors
    - Root: every existing page still loads (Verification step 4). Sub-path: authenticated `GET /svelte-pms/` returns 200 with front-desk data (SSR `askOrThrow` through Kit `fetch`) and the booking page search works in a browser (client `ask`) — Verification steps 5, 7
  notes for the artisan:
    - Requires P2's `relative: false` to be meaningful, but compiles without it.
    - If `resolve('/')` does not type-check or does not return `base + '/'` in @sveltejs/kit 2.70.4, the permitted fallback is `import { base } from '$app/paths'` (deprecated, still exported in v2) with `appBase = () => base`; say so in `notes`. No other fallback.
  tests: none in vitest (module depends on Kit virtual modules); behaviour asserted by P11 guard + Verification steps 4, 5, 7
}

P4: {
  kind: page-load                # server loads / form actions — auth
  files: [src/routes/login/+page.server.ts, src/routes/logout/+page.server.ts, src/routes/(app)/+layout.server.ts]
  depends_on: [P1, P3]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    import { appBase, appPath } from '$lib/shared/paths';  import { cookiePath } from '$lib/shared/domain/base-path';
    login/+page.server.ts:15   redirect(303, appPath('/'))
    login/+page.server.ts:55   path: cookiePath(appBase())            # httpOnly / sameSite / secure / maxAge untouched
    login/+page.server.ts:61   redirect(303, appPath(user.mustChangePassword ? '/account/password' : '/'))
    logout/+page.server.ts:7   redirect(303, appPath('/'))
    logout/+page.server.ts:14  cookies.delete(SESSION_COOKIE, { path: cookiePath(appBase()) })
    logout/+page.server.ts:15  redirect(303, appPath('/login'))
    (app)/+layout.server.ts:8  redirect(303, appPath('/login'))
    (app)/+layout.server.ts:9  redirect(303, appPath('/account/password'))   # `route.id !== '/(app)/account/password'` stays as is
  data: none (no DB change; session logic untouched)
  security: auth · cookie `Path` = base (Decision 4) · set and delete paths identical · `secure: url.protocol === 'https:'` unchanged · rate limit, timing equaliser, audit events untouched
  errors: none new
  acceptance:
    - Root build: login `Set-Cookie` contains `Path=/`; unauthenticated `GET /` → 303 `location: /login`
    - Sub-path build: login `Set-Cookie` contains `Path=/svelte-pms`; unauthenticated `GET /svelte-pms/` → 303 `location: /svelte-pms/login`; successful login → 303 `location: /svelte-pms/` (or `/svelte-pms/account/password` when must_change_password); `POST /svelte-pms/logout` clears the cookie (`Path=/svelte-pms`) and → 303 `/svelte-pms/login`
    - No other line of the three files changes
  tests: Verification steps 4–5 (curl). Full suite unchanged (no test imports these files)
}

P5: {
  kind: page-load                # universal loads — permission redirects
  files: [
    src/routes/(app)/+page.ts,
    src/routes/(app)/setup/+layout.ts,
    src/routes/(app)/setup/staff/+page.ts,
    src/routes/(app)/setup/roles/+page.ts,
    src/routes/(app)/reservations/[id]/receipt/+page.ts,
    src/routes/(app)/reports/+page.ts
  ]
  depends_on: [P3]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    import { appPath } from '$lib/shared/paths';
    (app)/+page.ts:12                     redirect(307, appPath(home))
    (app)/setup/+layout.ts:12             redirect(307, appPath(homePath(actor.permissions) ?? '/'))
    (app)/setup/staff/+page.ts:10         redirect(307, appPath('/setup'))
    (app)/setup/roles/+page.ts:10         redirect(307, appPath('/setup'))
    (app)/reservations/[id]/receipt/+page.ts:10  redirect(307, appPath('/reservations/' + params.id))
    (app)/reports/+page.ts:9              redirect(307, appPath('/reports/audit'))
  data: none
  security: permission checks (`can(...)`) untouched; only the redirect target string changes
  errors: none new
  acceptance:
    - Every `redirect(` in the six files passes its location through `appPath(`
    - `homePath` / `NAV` in src/lib/shared/ui/nav.ts untouched (still base-less route paths; nav.test.ts passes unchanged)
    - typecheck 0 errors
  tests: P11 guard; Verification step 7 (POS-role login lands on `/svelte-pms/pos`)
}

P6: {
  kind: slice-ui                 # app shell + section tab layouts
  files: [src/routes/(app)/+layout.svelte, src/routes/(app)/setup/+layout.svelte, src/routes/(app)/reports/+layout.svelte]
  depends_on: [P3]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    import { appPath, routePath } from '$lib/shared/paths';
    (app)/+layout.svelte:8    const current = $derived(routePath(page.url.pathname)); active(href) compares against `current` (same rule: '/' exact, others startsWith)
    (app)/+layout.svelte:17   href={appPath(item.href)}          # each-key stays (item.href)
    (app)/+layout.svelte:24   href={appPath('/account/password')}
    (app)/+layout.svelte:25   action={appPath('/logout')}
    (app)/setup/+layout.svelte:18   tabs.find((t) => t.href === routePath(page.url.pathname))
    (app)/setup/+layout.svelte:23   subtitle shows appPath(`/book/${data.setup.property.slug}`)
    (app)/setup/+layout.svelte:28   href={appPath(t.href)}        # `current.href === t.href` comparisons stay base-less
    (app)/reports/+layout.svelte:15 href={appPath(t.href)}
    (app)/reports/+layout.svelte:16-17  compare routePath(page.url.pathname) === t.href
  data: none
  security: none
  errors: none
  acceptance:
    - Tab / nav definitions (`{ href: '/setup', … }`) stay base-less; base applied only at render and stripped only at compare
    - Root: active nav + active Setup / Reports tab identical to today
    - Sub-path: at `/svelte-pms/` only "Front desk" has `aria-current="page"`; at `/svelte-pms/reports/audit` nav "Reports" and tab "Audit log" are current; at `/svelte-pms/setup/taxes` tab "Taxes" is current and the document title is `Setup · Taxes`
    - Sub-path SSR HTML contains `href="/svelte-pms/reservations"`, `href="/svelte-pms/account/password"`, `action="/svelte-pms/logout"`
    - No nav item added/renamed; header still fits at 1263 px (screenshot, Verification step 7)
  tests: P11 guard; Verification steps 5, 7
}

P7: {
  kind: slice-ui                 # front-office pages
  files: [
    src/routes/(app)/+page.svelte,
    src/routes/(app)/tape-chart/+page.svelte,
    src/routes/(app)/housekeeping/+page.svelte,
    src/routes/(app)/reservations/+page.svelte,
    src/routes/(app)/reservations/[id]/+page.svelte,
    src/routes/(app)/reservations/[id]/receipt/+page.svelte
  ]
  depends_on: [P3]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    import { appPath } from '$lib/shared/paths';
    (app)/+page.svelte:41              goto(appPath(`/reservations/${r.reservationId}`))
    (app)/+page.svelte:59              href={appPath('/reservations?new=1')}
    (app)/+page.svelte:74, 88          href={appPath(`/reservations/${o.reservationId}`)}
    (app)/tape-chart/+page.svelte:37   href={appPath('/reservations?new=1')}
    (app)/housekeeping/+page.svelte:35 href={appPath(`/reservations/${room.occupant.reservationId}`)}
    (app)/housekeeping/+page.svelte:37 href={appPath(`/reservations/${room.arrivalToday.reservationId}`)}
    (app)/reservations/+page.svelte:40 href={appPath('/reservations')}
    (app)/reservations/+page.svelte:61 goto(appPath(`/reservations/${r.id}`))
    (app)/reservations/+page.svelte:62 href={appPath(`/reservations/${r.id}`)}
    (app)/reservations/[id]/+page.svelte:54  href={appPath(`/reservations/${r.id}/receipt`)}   # target/rel stay
    (app)/reservations/[id]/+page.svelte:78  href={appPath(`/reservations/${b.id}`)}
    (app)/reservations/[id]/receipt/+page.svelte:13  href={appPath(`/reservations/${r.id}`)}
    # leave untouched (relative, resolve against current URL): (app)/+page.svelte:58, tape-chart:20, reservations/+page.svelte:24 and :32
  data: none · security: none · errors: none
  acceptance:
    - No `href="/…"`, `href={`/…`}` or `goto('/…')` / goto(`/…`) left in the six files
    - Relative `goto('?…')` / `href="?new=1"` lines unchanged
    - typecheck 0 errors; rendered markup otherwise identical (classes, text, attributes)
  tests: P11 guard; Verification step 7 click-through
}

P8: {
  kind: slice-ui                 # back-office pages + generated absolute URLs
  files: [
    src/routes/(app)/reports/+page.svelte,
    src/routes/(app)/reports/audit/+page.svelte,
    src/routes/(app)/channels/+page.svelte,
    src/routes/(app)/account/password/+page.svelte
  ]
  depends_on: [P3]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    import { appPath } from '$lib/shared/paths';
    (app)/reports/+page.svelte:21        exportHref = (dataset) => appPath(`/api/reports/export?dataset=${dataset}&from=${r.from}&to=${r.to}`)
    (app)/reports/+page.svelte:56        href={appPath(`/reservations/${l.reservationId}`)}
    (app)/reports/audit/+page.svelte:38  href={appPath('/reports/audit')}
    (app)/channels/+page.svelte:49       href={appPath(`/reservations/${o.reservationId}`)}
    (app)/channels/+page.svelte:64       value="{page.url.origin}{appPath(m.exportPath)}.ics"
    (app)/channels/+page.svelte:115      POST <code>{page.url.origin}{appPath('/api/public/channels/webhook')}</code>
    (app)/account/password/+page.svelte:19  goto(appPath(homePath(data.actor.permissions) ?? '/'))
    # leave untouched: reports/+page.svelte:19, reports/audit/+page.svelte:14,19 (relative `?qs`)
  data: read model `ChannelsView.exportPath` unchanged (base-less; handler cannot know the base — rule 3)
  security: displayed webhook / iCal URLs must be the externally reachable ones (origin + base + path) — partners copy them from this page
  errors: none
  acceptance:
    - Sub-path, Channels page SSR HTML: iCal input value = `<origin>/svelte-pms/api/public/ical/<token>.ics`; webhook text = `<origin>/svelte-pms/api/public/channels/webhook`; both URLs answer through the app (`GET` the .ics → 200 `text/calendar`)
    - Root: both strings identical to today
    - CSV export links download (200, `text/csv`) at root and under sub-path
    - typecheck 0 errors
  tests: P11 guard; Verification steps 5, 7
}

P9: {
  kind: slice-ui                 # feature components + public booking engine
  files: [
    src/lib/features/reservations/get-tape-chart/TapeChart.svelte,
    src/lib/features/reservations/create-reservation/NewReservationForm.svelte,
    src/lib/features/audit/AuditTrail.svelte,
    src/routes/book/[property]/+page.svelte
  ]
  depends_on: [P3]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    import { appPath } from '$lib/shared/paths';
    TapeChart.svelte:22            return appPath(`/reservations?${qs}`)
    TapeChart.svelte:30            href={appPath(`/reservations/${b.id}`)}
    NewReservationForm.svelte:57   await goto(appPath(`/reservations/${result.reservationId}`))
    AuditTrail.svelte:31           href={appPath(`/reservations/${e.reservationId}`)}
    book/[property]/+page.svelte:79  href={appPath(`/book/${data.slug}/confirmation?code=${confirmed.booking.confirmationCode}`)}
  data: none · security: public page — link target stays same-origin · errors: none
  acceptance:
    - No root-absolute `href` / `goto` left in the four files
    - Sub-path: `/svelte-pms/book/<slug>` → search returns offers, booking confirms, "Look up this booking later" opens `/svelte-pms/book/<slug>/confirmation?code=…` and the lookup works
    - typecheck 0 errors
  tests: P11 guard; Verification step 7
}

P10: {
  kind: ops                      # reference configs for the non-Docker server (examples, no secrets)
  files: [deploy/nginx-subpath.conf, deploy/svelte-pms.service, .gitattributes]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    # deploy/nginx-subpath.conf — two clearly separated sections, header comment says where each goes
    [http context]
      map $request_method $pms_login_limit_key { POST $binary_remote_addr; default ""; }
      limit_req_zone $pms_login_limit_key    zone=pms_login:10m  rate=10r/m;
      limit_req_zone $binary_remote_addr     zone=pms_public:10m rate=20r/s;
      upstream pms_subpath { server 127.0.0.1:3010; keepalive 16; }      # the only place the port appears
    [inside the existing `listen 443 ssl` server for app.flowstackdigital.xyz]
      comment (F2): place this block in the server context, not inside another location; position relative to the Magento include does not matter — `^~` guarantees the regex locations are skipped
      location = /svelte-pms { return 308 /svelte-pms/$is_args$args; }   # F4: keep query string
      location ^~ /svelte-pms/ {
        proxy_pass http://pms_subpath;            # NO URI → prefix kept, app sees /svelte-pms/...
        proxy_http_version 1.1; proxy_set_header Connection "";
        proxy_set_header Host $host; X-Real-IP $remote_addr; X-Forwarded-For $proxy_add_x_forwarded_for; X-Forwarded-Proto $scheme; X-Forwarded-Host $http_host;
        client_max_body_size 1m; proxy_read_timeout 60s; limit_req_status 429;
        nested: location ^~ /svelte-pms/_app/immutable/ → proxy_hide_header Cache-Control + add_header Cache-Control "public, max-age=31536000, immutable" always
        nested: location = /svelte-pms/login            → limit_req zone=pms_login burst=5 nodelay
        nested: location ^~ /svelte-pms/api/public/     → limit_req zone=pms_public burst=40 nodelay
        nested: location = /svelte-pms/healthz          → access_log off
        # every nested location repeats `proxy_pass http://pms_subpath;` and defines NO proxy_set_header of its own (so the parent's headers are inherited)
      }
      comments: zones are prefixed `pms_` to avoid clashing with other apps on the host · HSTS and robots.txt are host-level and affect sibling apps — not set here · rates mirror docker/nginx/default.conf · (F3) add_header in the immutable location replaces inherited host add_header values for static assets only · gzip is left to the host server block; enable gzip_types text/css application/javascript application/json image/svg+xml text/calendar there if missing
    # deploy/svelte-pms.service — systemd unit example
      [Unit] Description, After=network-online.target postgresql.service, Wants=network-online.target
      [Service] Type=simple · User=/Group= placeholder (dedicated unprivileged user) · WorkingDirectory=/var/www/app.flowstackdigital.xyz/svelte-pms
        EnvironmentFile=/var/www/app.flowstackdigital.xyz/svelte-pms/.env
        Environment=NODE_ENV=production      # (F1) the only Environment= line
        comment block "expected in .env (EnvironmentFile overrides Environment=)": HOST=127.0.0.1 · PORT=3010 · ORIGIN=https://app.flowstackdigital.xyz · ADDRESS_HEADER=X-Real-IP · DATABASE_URL · CHANNEL_WEBHOOK_SECRET · PII_ENCRYPTION_KEY · PII_ENCRYPTION_PREVIOUS_KEYS
        comment: ".env ORIGIN must be scheme+host only, no path, no trailing slash; XFF_DEPTH has no effect while ADDRESS_HEADER=X-Real-IP"
        commented alternative to ORIGIN: PROTOCOL_HEADER=X-Forwarded-Proto + HOST_HEADER=X-Forwarded-Host (only when ORIGIN is unset)
        ExecStart=/usr/bin/node build/index.js   (Node 22+; no node_modules needed — server deps are bundled)
        Restart=on-failure · RestartSec=3 · NoNewPrivileges=true · PrivateTmp=true · ProtectSystem=full
      [Install] WantedBy=multi-user.target
      comments: ORIGIN is scheme + host only, never the sub-path · BASE_PATH is build-time (`BASE_PATH=/svelte-pms npm run build`) and is not read at run time · service name `svelte-pms` matches README `APP_STOP_CMD="sudo systemctl stop svelte-pms"` · with ADDRESS_HEADER set, requests that bypass nginx must send `X-Real-IP` (adapter-node rejects them otherwise); `/svelte-pms/healthz` works either way
    # .gitattributes — append: `deploy/* text eol=lf`
  data: none
  security: no secrets or real credentials in either file · app binds 127.0.0.1 only (forwarded headers cannot be spoofed from outside) · login + public rate limits preserved under the prefix · ORIGIN fixed (CSRF origin check + `Secure` cookie do not depend on client-supplied headers)
  errors: none
  acceptance:
    - `proxy_pass` has no URI part anywhere; port `3010` appears once in the nginx file (upstream) and once in the unit file (inside the documented .env comment block)
    - Every path in the nginx file is under `/svelte-pms`; nothing touches `location /`
    - `nginx -t` passes when the two sections are placed in a minimal wrapper (`events {}` + `http { <http section> server { listen 80; <server section> } }`) — Verification step 8
    - `systemd-analyze verify` is not available in this environment → unit reviewed by auditor:security instead (stated, not claimed as run)
    - Files use LF endings; docker/nginx/default.conf and docker-compose.yml are not modified
  tests: Verification step 8
}

P11: {
  kind: test                     # regression guard — at root a missing prefix is invisible, so it must fail in CI
  files: [src/lib/shared/paths.guard.test.ts]
  depends_on: [P3, P4, P5, P6, P7, P8, P9]
  model: sonnet
  skills: [vitest-testing, verification-before-completion]
  signatures:
    # pure vitest, node env, no DB, no new dependency. Reads every src/**/*.{svelte,ts} (node:fs walk from process.cwd() or import.meta.glob '?raw'),
    # skipping *.test.ts and src/lib/shared/paths.ts. Reports offenders as `file:line: text`.
    FORBIDDEN (zero matches expected):
      1. /\b(?:href|action|formaction|src)=(?:"|'|\{`|\{"|\{')\/(?!\/)/      # root-absolute attribute
      2. /\bgoto\(\s*[`'"]\//                                               # root-absolute goto
      3. /\bredirect\(\s*\d{3}\s*,\s*[`'"]\//                               # root-absolute redirect
      4. /\bfetch\(\s*[`'"]\//                                              # root-absolute fetch
      5. /\.origin\}\//                                                     # origin + un-prefixed path in markup
      6. /from\s+['"]\$app\/paths['"]/                                      # only src/lib/shared/paths.ts may import it
  data: none · security: none · errors: none
  acceptance:
    - Test passes on the tree after wave 3
    - Positive controls in the same file: each regex matches a sample offending line (`<a href="/reservations">`, "goto('/x')", "redirect(303, '/login')", "fetch('/api/x')", "{page.url.origin}/api/x", "import { base } from '$app/paths'") and does not match the allowed forms (`href="?new=1"`, `href={appPath('/x')}`, "goto(`?${qs}`)", `{ href: '/setup', label: 'Property' }`, "path: '/api/staff'")
    - `src/lib/shared/paths.ts` contains the single `$app/paths` import (asserted separately: exactly one file matches regex 6 when the exclusion is lifted)
  tests: src/lib/shared/paths.guard.test.ts — cases: "no root-absolute URLs in src", "only shared/paths.ts imports $app/paths", "patterns catch known offenders", "patterns allow relative and wrapped forms"
}
```

---

## Waves

| Wave | Packages | Files (disjoint within the wave) |
| --- | --- | --- |
| 1 | P1, P10 | `shared/domain/base-path.{js,test.ts}` · `deploy/*`, `.gitattributes` |
| 2 | P2, P3 | `svelte.config.js` · `shared/paths.ts`, `shared/cqrs/client.ts` |
| 3 | P4, P5, P6, P7, P8, P9 | 3 server files · 6 universal loads · 3 layouts · 6 pages · 4 pages · 4 components/pages (no path appears twice; `+page.ts` and `+page.svelte` of the same route are in different packages by design) |
| 4 | P11 | `shared/paths.guard.test.ts` |

Orchestrator gate between waves: typecheck after wave 2 and after wave 3.

## Hot-files

| Hot file | Owner | Wave |
| --- | --- | --- |
| `src/lib/shared/cqrs/client.ts` (`cqrs/*`) | P3 | 2 |
| `src/routes/(app)/+layout.svelte` | P6 | 3 |
| `svelte.config.js` (not on the list; single owner) | P2 | 2 |
| Not touched: `schema.ts`, `enums.ts`, `server/domain/*`, `audit/record.ts`, `audit-labels.ts`, `testkit.ts`, `seed.ts`, `package.json`, `docker-compose.yml`, `docker/nginx/default.conf`, `docker/app/Dockerfile`, `hooks.server.ts`, `shared/ui/nav.ts`, all 61 `contract.ts` | — | — |

## Backward compatibility

| Changed thing | Callers checked | Impact |
| --- | --- | --- |
| `send` / `ask` / `askOrThrow` URL building | 22 route/load files + `action.svelte.ts` + 4 `.svelte` callers (grep `shared/cqrs/client`) | none — signatures unchanged; at base `''` the URL is byte-identical |
| Contract `name` / `path` / input / result | all 61 contracts | unchanged (paths stay base-less route paths) |
| `ChannelsView.exportPath` | `(app)/channels/+page.svelte:64` only | unchanged value; UI prefixes it (P8) |
| `NAV` / `homePath` | `(app)/+layout.svelte`, `(app)/+page.ts`, `(app)/setup/+layout.ts`, `(app)/account/password/+page.svelte`, `nav.test.ts` | unchanged; consumers wrap with `appPath` |
| Session cookie `Path` | login set + logout delete | `/` at root (existing local sessions keep working); `/svelte-pms` on staging (nothing deployed there yet — `pending-deploys.md`) |
| `kit.paths.relative: false` | SSR HTML asset URLs | `./_app/…` → `/_app/…` at root; `docker/nginx/default.conf` `location /_app/immutable/` still matches |
| Schema / kernel / enums / audit labels / scripts / `seed.ts` / `testkit.ts` | — | not touched |
| CLI output `Public booking page: /book/<slug>` (`server/maintenance/bootstrap.ts:148`, `scripts/seed.ts:116`) | — | left base-less on purpose (CLI cannot know the build-time base); README note (O3) |

## Risks

- **R1** `paths.relative` must be `false` (Decision 2). If someone flips it back, active-tab logic and displayed URLs break only in SSR HTML — Verification step 5 greps SSR output for absolute `/svelte-pms/…` hrefs.
- **R2** `appBase()` derives from `resolve('/')`; fallback to deprecated `base` is pre-approved in P3 notes. First thing to revisit on a SvelteKit 3 upgrade.
- **R3** Shared origin: every app under `app.flowstackdigital.xyz` is same-origin with the PMS. An XSS in a sibling app can call PMS APIs with the staff session; SvelteKit's CSRF origin check and CSP `'self'` do not separate sibling paths. Cookie `Path` only stops the token being sent to sibling backends. Accepted consequence of the sub-path decision for a non-production staging host — must be recorded in the ARCHITECTURE decision (O4) and reviewed again before any production use.
- **R4** Forgetting `BASE_PATH` on the staging build yields a root build → every proxied request 404s. Loud, caught by the first curl; README states the build command.
- **R5** `appPath` is not idempotent — never pass `page.url.pathname` or an `appPath` result back in (would produce `/svelte-pms/svelte-pms/…`). Compare with `routePath`, render with `appPath`.
- **R6** At root, a forgotten prefix is invisible → P11 guard. The guard cannot see un-prefixed variables (`redirect(307, home)`); those call sites are enumerated in P5/P8 acceptance.
- **R7** `static/robots.txt` is served at `/svelte-pms/robots.txt`, which crawlers ignore; robots policy on staging is the host's root `robots.txt`. Deferred (not in scope).
- **R8** With `ADDRESS_HEADER=X-Real-IP`, a request that bypasses nginx without that header makes adapter-node fail on `getClientAddress()` (login, public endpoints). Local probes go through nginx or send the header.

## Questions

None blocking.

## Assumptions (non-blocking; say so at the checkpoint to change)

- **A1** Reference configs live in `deploy/` (artisan package P10) rather than `docs/deploy/`, because `docs/*` is orchestrator-only. To use `docs/deploy/` instead, drop P10 and write the same two files as an orchestrator step using P10's `signatures` as the content spec.
- **A2** Upstream port `3010` (staging; already set in the server `.env`). Single occurrence per file.
- **A3** The Docker image stays root-only: no `BASE_PATH` build arg, Dockerfile `HEALTHCHECK` path unchanged. Sub-path is for the non-Docker staging server.
- **A4** Multi-segment bases (`/a/b`) are accepted by the validator; `/` alone is rejected (use empty for root).
- **A5** `ORIGIN` (fixed) is preferred over `PROTOCOL_HEADER` / `HOST_HEADER` on staging; the header variant is shown commented in the unit file.
- **A6** `.env.example` is not changed — `BASE_PATH` is deliberately not an `.env` setting (Decision 5).
- **A7** Setup subtitle shows the prefixed path as text (`Public booking page: /svelte-pms/book/<slug>`); turning it into a link is out of scope.

## Deps

None. No npm additions, no version changes.

## Orchestrator-owned steps (docs + memory — not packages)

- **O3 `README.md`**
  - "Servers without Docker": build line becomes `npm ci && BASE_PATH=/svelte-pms npm run build && npm run build:tools` for a sub-path deploy (plain `npm run build` = root); short deploy note: `BASE_PATH` is build-time, validated (empty or `/segment`, no trailing slash), not read from `.env`; run with `deploy/svelte-pms.service`; proxy with `deploy/nginx-subpath.conf` (`proxy_pass` without URI); `ORIGIN` = scheme + host only (no path, no trailing slash; it lives in `.env`, which overrides the unit's `Environment=`; `XFF_DEPTH` is ignored with `ADDRESS_HEADER=X-Real-IP`); health check `GET /svelte-pms/healthz`.
  - "Operations": webhook and iCal URLs are `<origin><base>/api/public/…` (copy them from Channels); CLI output prints `/book/<slug>` without the base.
- **O4 `docs/ARCHITECTURE.md`** — append:
  ```
  DECISION: Sub-path deployment via build-time BASE_PATH
  STATUS: accepted
  CONTEXT: Staging shares the host app.flowstackdigital.xyz with other apps and is served at /svelte-pms behind host nginx; local dev and the Docker stack must stay at root with no configuration.
  OPTIONS:
    A. Subdomain — clean origin isolation, needs DNS + certificate per app (rejected by the owner for staging)
    B. Sub-path with kit.paths.base from BASE_PATH (build-time), paths.relative=false, one seam src/lib/shared/paths.ts (appPath/routePath), cookie Path=base
    C. Proxy strips the prefix and rewrites HTML/redirects — no app change, breaks absolute URLs, cookies and client-side fetches
  RECOMMENDATION: B — the framework owns the prefix; one validated value, one module that applies it.
  CONSEQUENCE: Easier: same code runs at root or under any prefix; a guard test fails on root-absolute URLs. Harder: the base is baked into the build (one build per prefix); every new link/redirect/fetch must go through appPath(); the app shares an origin with sibling apps on the host (XSS there reaches PMS sessions) — acceptable for staging, revisit before production.
  ```
- **O5 `PROJECT_CONTEXT.md`** — §3 code map: add `src/lib/shared/paths.ts` (`appBase` / `appPath` / `routePath`; only importer of `$app/paths`) and `base-path` to the `shared/domain` list; append to §4 rule 9 (F5): "URLs — never hard-code a root-absolute URL; `appPath()` for href / action / goto / redirect / fetch, `routePath()` before comparing `page.url.pathname`; contract `path` and `NAV` hrefs stay base-less; `shared/paths.ts` is the only `$app/paths` importer and must not be imported by handlers or server/domain (rule 3)". Mirror in Obsidian `conventions.md`.
- **O6 Obsidian** — `pending-deploys.md` line (sub-path support; staging build needs `BASE_PATH=/svelte-pms`, systemd unit, nginx snippet); `log/2026-11.md` + `index.md` entry.

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
```

1. `node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'` → 0 errors (warnings not above the current 40).
2. `node22 'npx vitest run src/lib/shared/domain/base-path.test.ts src/lib/shared/paths.guard.test.ts src/lib/shared/ui/nav.test.ts'` → all pass.
3. `node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'` → full suite green (305 existing + new).
4. **Root regression** — `docker compose up -d --build`, then against `http://localhost:8088`: `/healthz` → 200 · `/login` → 200 · `GET /` unauthenticated → 303 `location: /login` · login POST → `Set-Cookie: pms_session=…; Path=/` · front desk loads with data · `/book/<slug>` search works.
5. **Sub-path build + run** (prefix kept, exactly what `proxy_pass` without URI forwards):
   - `node22 'BASE_PATH=/svelte-pms npx vite build'`
   - run `node build/index.js` from the repo root in a `node:22-alpine` container on `svelte-app_default` with `PORT=3100 HOST=0.0.0.0 ORIGIN=http://localhost:3100`, the stack's `DATABASE_URL` / `CHANNEL_WEBHOOK_SECRET` / `PII_ENCRYPTION_KEY`, **without** `ADDRESS_HEADER`, published on `127.0.0.1:3100`
   - `curl -s -o /dev/null -w '%{http_code}' http://localhost:3100/svelte-pms/healthz` → `200`; same for `/healthz` → `404`
   - `curl -s -o /dev/null -w '%{http_code} %{url_effective}' -L http://localhost:3100/svelte-pms` → `200 http://localhost:3100/svelte-pms/login`
   - `curl -sI http://localhost:3100/svelte-pms/` → `303`, `location: /svelte-pms/login`
   - login page HTML references `/svelte-pms/_app/immutable/…` and one of those asset URLs returns 200; no `"/_app/` reference
   - `curl -s 'http://localhost:3100/svelte-pms/api/public/availability?property=<slug>&checkIn=<d1>&checkOut=<d2>&adults=2&children=0'` → JSON `{"ok":…}`; the same path without the prefix → 404
   - `curl -i -c jar -H 'Origin: http://localhost:3100' -d 'email=…&password=…' http://localhost:3100/svelte-pms/login` → 303 `location: /svelte-pms/` (or `/svelte-pms/account/password`) and `Set-Cookie` with `Path=/svelte-pms; HttpOnly; SameSite=Lax`
   - `curl -s -b jar http://localhost:3100/svelte-pms/` → 200; HTML contains `href="/svelte-pms/reservations"`, `action="/svelte-pms/logout"`, front-desk data (not an error page)
   - `curl -s -b jar http://localhost:3100/svelte-pms/channels` contains `http://localhost:3100/svelte-pms/api/public/channels/webhook`
   - `curl -i -b jar -H 'Origin: http://localhost:3100' -X POST http://localhost:3100/svelte-pms/logout` → 303 `location: /svelte-pms/login`, cookie cleared with `Path=/svelte-pms`
6. `node22 'BASE_PATH=svelte-pms/ npx vite build'` → non-zero exit, output contains `BASE_PATH must be`.
7. **Browser (Playwright, sub-path server from step 5)** — screenshot `http://localhost:3100/svelte-pms/` logged in at 1263 px: nav fits without scrolling, "Front desk" active. Click-through: reservation row → detail → Folio receipt → Back; Reports → Audit log tab; Setup → Taxes tab; POS-role login lands on `/svelte-pms/pos`; public `/svelte-pms/book/<slug>`: search → book → "Look up this booking later" → lookup. No request in the network log goes outside `/svelte-pms/`.
8. `deploy/nginx-subpath.conf`: wrap the two sections as described in P10 acceptance and run `nginx -t` in the `nginx` image → syntax ok.
9. Clean up: stop the step-5 container; `rm -rf build` (it holds the sub-path build; the Docker image builds its own and ignores `./build`).
10. **Staging post-deploy smoke (F2)** — on https://app.flowstackdigital.xyz after the deploy:
   (a) `curl -sI …/svelte-pms/healthz` → 200 `application/json`
   (b) a real `/svelte-pms/_app/immutable/…js` URL from the login HTML → 200 `text/javascript`, `cache-control: …immutable` (not a Magento 404)
   (c) `/svelte-pms/x.php` and `/svelte-pms/x.css` → SvelteKit plain-text `Not found` (no Magento regex shadowing)
   (d) `/svelte-pms` → 308 to `/svelte-pms/`
   (e) login POST sets `Path=/svelte-pms; Secure; HttpOnly`
   (f) Magento root and `/static/…`, `/gti_north/`, `/fit-tracker/` unaffected (same status as before the deploy)
   (g) `.env` ORIGIN is scheme+host only (F1)
