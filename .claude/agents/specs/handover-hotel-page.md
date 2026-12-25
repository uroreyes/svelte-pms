# Handover — Hotel page + single checkout page

## Header

- **Scope:** `docs/superpowers/specs/2026-12-25-hotel-page-design.md` (approved, option B). Not a PR-xx item. No new dependency.
- **Migrations planned:** `0009_hotel_content` (no hand-written SQL).
- **Pages:** `/book/[property]` = hotel page · new `/book/[property]/checkout` · delete `rooms`, `review`, `billing`, `payment` · new `[step]` redirect for those old URLs · `done`, `confirmation` stay. Staff: no new tab, no nav change.
- **New contracts (6):** `setup.updateRoomType`, `setup.uploadPhoto`, `setup.updatePhoto`, `setup.deletePhoto`, `bookingEngine.hotel` (public), `bookingEngine.photo` (public). Access test count 60 → 66. No new permission key (`setup.manage`).
- **Audit labels:** `setup.updateRoomType` 'Room type changed' · `setup.uploadPhoto` 'Photo uploaded' · `setup.updatePhoto` 'Photo changed' · `setup.deletePhoto` 'Photo deleted'.
- **PII_KEYS:** add `imageData` (not PII; image bytes must never be logged). `ENTITY_KEYS`: add `photoId`.
- **Skills used:** writing-and-executing-plans (writing mode).
- **Security-sensitive:** P3 (body limit, public binary adapter), P4 (upload), P6 (public queries), P11 (PII, double submit).
- **URLs:** `appPath()` for every href / src / goto / redirect; contract `path`, `stepPath()`, `photoPath()` stay base-less.

## Upload and serving design (binding)

- Upload = ordinary command: `POST` JSON `{ roomTypeId, alt, imageData }` (base64, no data: prefix) → one transaction → ack `{ photoId }`. No multipart. JSON content type keeps the cross-origin protection.
- Browser re-encodes to JPEG before upload (strips EXIF/GPS). Server never trusts a client type: it sniffs magic bytes and stores the derived type.
- Serving = public query `bookingEngine.photo` through `executePublicQuery`; adapter `publicFile` returns bytes. URL `/api/public/photo?property=<slug>&id=<uuid>`, built with `appPath(photoPath(slug, id))` (works under `BASE_PATH`).
- Size chain, **no nginx / compose / systemd change**:

| Layer | Limit |
| --- | --- |
| nginx `client_max_body_size` (`docker/nginx/default.conf`, `deploy/nginx-subpath.conf`) | 1m (unchanged) |
| adapter-node `BODY_SIZE_LIMIT` (unset in `docker-compose.yml` and `deploy/svelte-pms.service`) | default 512K (unchanged) |
| upload route `maxBodyBytes` (other routes stay 256 KiB) | 500 KiB |
| base64 of one photo | ≤ 491 520 chars |
| decoded photo | ≤ 360 KiB |

- nginx `/api/public/` rate limit (20 r/s, burst 40) stays: pages load ≤ ~20 images at once (lazy loading, one image per room, Setup room galleries collapsed).

## Packages

```
P1: {
  kind: migration
  files: [src/lib/server/db/schema.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
    property adds (all text notNull default ''): description, checkInTime 'check_in_time', checkOutTime 'check_out_time',
      importantInfo 'important_info', childPolicy 'child_policy', extraBedPolicy 'extra_bed_policy', petPolicy 'pet_policy', bookingTerms 'booking_terms'
      plus facilities: text('facilities').array() notNull default '{}'::text[]
    roomType adds: description text notNull default ''; bedType 'bed_type' text notNull default ''; sizeSqm integer('size_sqm') nullable, check room_type_size_ck (NULL or > 0)
    new table photo: id pk(); propertyId → property notNull; roomTypeId → roomType nullable (null = hotel gallery);
      contentType 'content_type' text notNull; bytes bytea notNull; alt text notNull default ''; sortOrder 'sort_order' integer notNull default 0; createdAt
      index photo_gallery_idx (propertyId, roomTypeId, sortOrder)
      check photo_type_ck: content_type IN ('image/jpeg','image/png','image/webp')
      check photo_size_ck: octet_length(bytes) <= 368640
  data: existing rows take defaults; no data migration. Not touched by the operational reset (configuration, not operational data).
  acceptance: generated SQL creates the columns above and a "bytea" column
  tests: P12
}

P2: {
  kind: domain-kernel            # pure, isomorphic
  files: [src/lib/shared/domain/photo.ts, src/lib/shared/domain/photo.test.ts]
  depends_on: []
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;  export type PhotoType
    export const MAX_PHOTO_BYTES = 360 * 1024;
    export const MAX_PHOTO_BASE64 = (MAX_PHOTO_BYTES / 3) * 4;          # 491520
    export const MAX_UPLOAD_BODY_BYTES = 500 * 1024;                    # must stay under adapter-node's 512K default
    export const MAX_GALLERY_PHOTOS = 12;
    export interface PhotoRef { id: string; alt: string }
    export function sniffImageType(bytes: Uint8Array): PhotoType | null
    export function photoPath(slug: string, id: string): string          # `/api/public/photo?property=${slug}&id=${id}`
  rules: JPEG FF D8 FF · PNG 89 50 4E 47 0D 0A 1A 0A · WebP 'RIFF' + 4 any bytes + 'WEBP'; anything else (SVG, GIF, HTML, empty, truncated) → null
  tests: the three types; SVG / GIF / RIFF-WAVE / empty / 2 bytes → null; MAX_PHOTO_BASE64 + 1024 <= MAX_UPLOAD_BODY_BYTES < 512 * 1024
}

P3: {
  kind: domain-kernel            # HTTP adapter
  files: [src/lib/server/cqrs/endpoint.ts, src/lib/server/cqrs/endpoint.test.ts]
  depends_on: []
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    export async function readJsonBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown>
    export function staffCommand<C>(contract: C, handler: CommandHandler<C>, opts?: { maxBodyBytes: number }): RequestHandler
    export function publicFile<C extends QueryContract<z.ZodType, { contentType: string; bytes: Uint8Array }>>(contract: C, handler: PublicQueryHandler<C>, opts: PublicOptions): RequestHandler
  rules:
    - publicFile: guardRate, executePublicQuery(searchParams); 200 body new Uint8Array(bytes) with headers content-type,
      'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'public, max-age=86400'
    - errors: same JSON shape and status as respond() (toApiError), cache-control no-store
  callers: readJsonBody and staffCommand only used through endpoint.ts and existing one-line routes; optional arguments, no caller changes
  tests (endpoint.test.ts): 300 KiB JSON rejected by default ('Request body too large'), accepted with maxBytes 500 KiB; non-JSON content type still rejected
}

P4: {
  kind: contract + handler + route-adapter
  files: [
    src/lib/features/setup/upload-photo/contract.ts, src/lib/features/setup/upload-photo/handler.server.ts,
    src/lib/features/setup/update-photo/contract.ts, src/lib/features/setup/update-photo/handler.server.ts,
    src/lib/features/setup/delete-photo/contract.ts, src/lib/features/setup/delete-photo/handler.server.ts,
    src/routes/api/setup/photos/+server.ts, src/routes/api/setup/photos/update/+server.ts, src/routes/api/setup/photos/delete/+server.ts,
    src/lib/server/audit/record.ts, src/lib/shared/domain/audit-labels.ts
  ]
  depends_on: [P1, P2, P3]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    UploadPhoto = command<{ photoId: string }>()  'setup.uploadPhoto' '/api/setup/photos' 'setup.manage'
      input { roomTypeId: id.nullable(), alt: z.string().trim().max(160).default(''), imageData: z.base64().min(1).max(MAX_PHOTO_BASE64) }
    UpdatePhoto = command<{ photoId: string }>()  'setup.updatePhoto' '/api/setup/photos/update' 'setup.manage'
      input { photoId: id, alt: z.string().trim().max(160).optional(), move: z.enum(['earlier','later']).optional() }
    DeletePhoto = command<{ photoId: string }>()  'setup.deletePhoto' '/api/setup/photos/delete' 'setup.manage'
      input { photoId: id }
    export const uploadPhoto / updatePhoto / deletePhoto: CommandHandler<typeof X>
    route: export const POST = staffCommand(UploadPhoto, uploadPhoto, { maxBodyBytes: MAX_UPLOAD_BODY_BYTES })   # others: staffCommand(X, x)
  data:
    - each handler first locks the property row: select id … where id = actor.propertyId .for('no key update') (serialises count and order)
    - upload: roomTypeId → must exist with propertyId = actor.propertyId; gallery = (propertyId, roomTypeId | isNull); count >= MAX_GALLERY_PHOTOS → conflict;
      sortOrder = max + 1
    - update: target scoped by (id, propertyId); move swaps with the neighbour and rewrites sortOrder = index; at either end = no-op
    - never select photo.bytes here
  security:
    - tenant scoping on every lookup; content type from sniffImageType only
    - wrap the insert: catch → throw new Error(`photo insert failed (${pgErrorCode(e) ?? 'unknown'})`) — a Drizzle error message echoes params (the bytes) into toApiError's console.error
    - PII_KEYS += 'imageData' (otherwise redact() would store 500 chars of it in audit_event)
  errors: invalid('Only JPEG, PNG or WebP images are accepted') · conflict('A gallery holds at most 12 photos') · notFound('Room type') · notFound('Photo')
  acceptance: non-image bytes and a 13th photo write nothing; another property's photo / room type → NOT_FOUND; audit input.imageData = '[redacted]'
  tests: P12
}

P5: {
  kind: contract + handler + route-adapter
  files: [
    src/lib/features/setup/update-property-settings/contract.ts,
    src/lib/features/setup/update-room-type/contract.ts, src/lib/features/setup/update-room-type/handler.server.ts,
    src/routes/api/setup/room-types/update/+server.ts,
    src/lib/features/setup/get-setup/contract.ts, src/lib/features/setup/get-setup/handler.server.ts
  ]
  depends_on: [P1, P2]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    UpdatePropertySettings.input adds, all optional (omitted = keep, '' / [] = clear; handler unchanged):
      description max 2000 · facilities z.array(shortText(60)).max(40) · checkInTime, checkOutTime max 40 · importantInfo max 2000
      childPolicy, extraBedPolicy, petPolicy max 1000 · bookingTerms max 4000 (strings trimmed)
    UpdateRoomType = command<{ roomTypeId: string }>()  'setup.updateRoomType' '/api/setup/room-types/update' 'setup.manage'
      input { roomTypeId: id, description: trimmed max 1000, bedType: trimmed max 60, sizeSqm: z.number().int().min(1).max(1000).nullable() }
    export const updateRoomType: CommandHandler<typeof UpdateRoomType>   # update where id AND propertyId, returning; none → notFound('Room type')
    SetupView.property adds the nine content fields + photos: PhotoRef[] (hotel gallery)
    SetupView.roomTypes[] adds: description, bedType, sizeSqm: number | null, photos: PhotoRef[]
  data: photos query selects id, alt, roomTypeId only; where propertyId = actor.propertyId; order sortOrder, createdAt
  callers: SetupView additive (setup layout, taxes, catalog, rooms pages unaffected); UpdatePropertySettings new fields optional (setup page, booking-wizard test unaffected)
  tests: P12
}

P6: {
  kind: contract + handler + route-adapter
  files: [
    src/lib/features/booking-engine/get-hotel/contract.ts, src/lib/features/booking-engine/get-hotel/handler.server.ts,
    src/lib/features/booking-engine/get-photo/contract.ts, src/lib/features/booking-engine/get-photo/handler.server.ts,
    src/routes/api/public/hotel/+server.ts, src/routes/api/public/photo/+server.ts
  ]
  depends_on: [P1, P2, P3]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    GetHotel = query<HotelView>()  'bookingEngine.hotel' '/api/public/hotel' 'public'  input { property: z.string().regex(/^[a-z0-9-]{1,60}$/) }
    HotelView { today: string;
      property: { name; address; currency; description; facilities: string[]; checkInTime; checkOutTime; importantInfo; childPolicy; extraBedPolicy; petPolicy; bookingTerms };
      photos: PhotoRef[];
      roomTypes: { id; name; description; bedType; sizeSqm: number | null; maxOccupancy: number; amenities: string[]; photos: PhotoRef[] }[] }
    GetPhoto = query<{ contentType: PhotoType; bytes: Uint8Array }>()  'bookingEngine.photo' '/api/public/photo' 'public'  input { property: slug regex, id }
    route hotel: publicQuery(GetHotel, getHotel, { rate: { limit: 60, windowMs: 60_000 } })
    route photo: publicFile(GetPhoto, getPhoto, { rate: { limit: 600, windowMs: 60_000 } })
  data: loadPropertyBySlug + businessDate (server/domain/property); roomTypes ordered by baseRateCents (same as search); listing never selects bytes;
    getPhoto = photo inner join property where property.slug = input.property and photo.id = input.id
  security: GetHotel returns only the listed fields (no ids of the property, no bank details, no counts); a photo id of another property → 404
  errors: notFound('Property') · notFound('Photo')
  tests: P12
}

P7: {
  kind: domain-kernel            # module-level wizard state + redirects
  files: [src/lib/features/booking-engine/wizard.ts, src/lib/features/booking-engine/wizard.test.ts,
          src/routes/book/[property]/done/+page.ts, src/routes/book/[property]/[step]/+page.ts]
  depends_on: []                 # orchestrator deletes the four old page folders first
  model: haiku
  skills: [writing-and-executing-plans, vitest-testing, verification-before-completion]
  signatures:
    export type Step = 'hotel' | 'checkout';
    export function missingStep(draft: Draft, step: Step): Step | null   # checkout needs checkIn, checkOut > checkIn, rooms.length >= 1 → 'hotel'
    export function stepPath(slug: string, step: Step | 'done'): string   # hotel → `/book/${slug}`, else `/book/${slug}/${step}`
    export function fromNightCents(offers: AvailabilityOffer[]): number | null   # lowest quote.nights[].rateCents over bookable offers
    Draft, DoneRecord, storage, resolveCart, cartTotal, isSoldOut: unchanged
    done/+page.ts: missing record → stepPath(slug, 'hotel')
    [step]/+page.ts: 'rooms' → redirect(307, appPath(stepPath(slug,'hotel'))); 'review' | 'billing' | 'payment' → …'checkout'; anything else → error(404)
  acceptance: wizard.test.ts passes (old payment-field guard cases removed; fromNightCents: none bookable → null, ignores unbookable)
  note: old hotel +page.svelte fails typecheck until P10
}

P8: {
  kind: slice-ui
  files: [src/lib/features/setup/upload-photo/PhotoManager.svelte, src/lib/features/setup/upload-photo/resize.ts,
          src/routes/(app)/setup/+page.svelte, src/routes/(app)/setup/rooms/+page.svelte]
  depends_on: [P4, P5]
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    resize.ts: export async function toUploadJpeg(file: File): Promise<string>   # base64 without data: prefix
      createImageBitmap → canvas filled white → toBlob('image/jpeg'); try longest edge 1600 (q .85 .75 .65), 1200 (.75 .6), 900 (.7);
      first blob <= MAX_PHOTO_BYTES wins; none → throw. No object/blob URLs (CSP img-src).
    PhotoManager props: { slug: string; roomTypeId: string | null; photos: PhotoRef[] }
  rules:
    - file input accept="image/jpeg,image/png,image/webp" multiple; upload sequentially, stop at first failure; invalidates ['app:setup']
    - each photo: thumbnail src={appPath(photoPath(slug, p.id))} loading="lazy", alt input + Save, Move earlier / Move later, Delete (confirm()); all buttons labelled
    - decode/compress failure → visible role="alert" message; command errors → <ErrorNote>
    - Property tab: add inputs for the nine content fields to the existing form (facilities = textarea, one per line; blank lines dropped); PhotoManager (roomTypeId null) in a second card
    - Rooms tab: per room type card a <details> "Hotel page content": description, bed type, size (m²) with Save (UpdateRoomType), and PhotoManager
  acceptance: upload, alt edit, reorder, delete persist across reload; fits 1263 px; no root-absolute URL
  tests: P12 (server); click-through in Verification
}

P9: {
  kind: ops
  files: [src/lib/server/maintenance/seed-content.ts, src/lib/server/maintenance/seed-demo.ts, scripts/seed.ts, scripts/ops/seed.sh, package.json]
  depends_on: [P4, P5]           # and the orchestrator's photo download
  model: haiku
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    export const DEMO_PHOTOS: readonly { file: string; roomType: string | null; alt: string }[]   # files in scripts/demo-photos/; look at each image to write the alt
    export async function seedDemoContent(db: DB, opts: { propertySlug: string; operatorEmail: string | null; photoDir: URL; now: Date }): Promise<{ photos: number; skipped: string[] }>
    seed-demo.ts: export resolveOperator (no behaviour change)
    seed.ts: flags '--no-demo' | '--content'; photoDir = new URL('./demo-photos/', import.meta.url)
    package.json build:tools: append ` && cp -r scripts/demo-photos dist-tools/`   # docker/migrate copies dist-tools, so no Dockerfile change
    seed.sh: also accept --content; usage line and header comment updated
  rules:
    - writes go through executeCommand: UpdatePropertySettings (pass current name/address/currency/timezone/roomPostingMode), UpdateRoomType, UploadPhoto
    - idempotent, never overwrites: property content only if description = ''; room type only if its description = ''; photos only into an empty gallery
    - room types matched by name ('Classic Double', 'Deluxe King', 'Family Suite'); missing → skipped entry
    - every sample text field starts with "Sample: "; facilities: a short sample list, first entry 'Sample: facilities'
    - `--content`: existing harbor-house only (else log "Not seeded yet" and exit 1); fresh seed with demo also calls seedDemoContent; --no-demo does not
    - errors printed with errorSummary (never params)
  acceptance: second run adds nothing; dist-tools/demo-photos exists after build:tools
  tests: P12
}

P10: {
  kind: page-load + slice-ui
  files: [src/routes/book/[property]/+page.ts, src/routes/book/[property]/+page.svelte, src/lib/features/booking-engine/ui/PhotoGallery.svelte]
  depends_on: [P6, P7]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    +page.ts: load → { slug, hotel: await askOrThrow(GetHotel, { property: params.property }, fetch) }   (+layout.ts already has ssr = false)
    PhotoGallery props: { slug: string; photos: PhotoRef[]; name: string; variant: 'hotel' | 'room' }
      hotel: large first image + up to 4 thumbnails, "Show all N photos" toggles the rest · room: one image with previous/next buttons and "i / N"
      all images loading="lazy"; alt = photo.alt || `${name} photo ${i + 1}`; empty photos → render nothing
  rules:
    - reuse from today's dates and rooms pages (copy rooms/+page.svelte logic before the orchestrator deletes it: git show HEAD:…): draft, setCart, search, resolveCart, notice, calendar open/pick/changeStay
    - dates bar: check-in, check-out, adults, children bound to LOCAL state, copied to the draft only on submit (draft never holds unsearched dates);
      draft without valid dates or checkIn < hotel.today → today / today+1 (addDays)
    - order: name + address, dates bar, gallery, "From {price} per night" (fromNightCents), rooms, overview, location (address), facilities, policies
    - rooms from hotel.roomTypes (shown even when search fails): photos, description, size m², bed type, sleeps, amenities; offers matched by roomTypeId,
      one rate row each with badges, price details, total per room, "Book" button (same disable rules: searching, !bookable, 5 rooms, maxRooms)
    - per room "Availability" button → <BookingCalendar slug roomTypeId bind:checkIn bind:checkOut/>, one open at a time; "Change stay to …" also updates the dates bar
    - bottom bar (fixed, only when view && cart.length): each room with Remove button, "N room(s)", total, "Continue" → saveDraft, goto checkout; page has bottom padding so nothing is covered
    - empty property field / list → section hidden; text via {…} with whitespace-pre-line, never {@html}
  errors: <ErrorNote> for search errors
  acceptance:
    - one page: browse, pick dates, book up to 5 rooms, continue
    - empty content and empty galleries show no heading or placeholder
    - refresh keeps dates, party, rooms; no horizontal scroll at 390 px; paths.guard.test.ts passes
  tests: P7 (logic); Verification
}

P11: {
  kind: page-load + slice-ui
  files: [src/routes/book/[property]/checkout/+page.ts, src/routes/book/[property]/checkout/+page.svelte, src/lib/features/booking-engine/ui/StaySummary.svelte]
  depends_on: [P6, P7]
  model: sonnet
  skills: [writing-and-executing-plans, verification-before-completion]
  signatures:
    +page.ts: missingStep(loadDraft(slug), 'checkout') → redirect(307, appPath(stepPath(slug, 'hotel'))); return { slug, hotel: await askOrThrow(GetHotel, …) }
    StaySummary props: { hotelName: string; offers: AvailabilityOffer[]; checkIn; checkOut; party: { adults; children }; currency }   (onremove removed)
      shows hotel, dates, nights count; per room: name, plan, "Non-refundable" or refundable / free-cancellation text, per-night lines, taxes, room total; grand total = cartTotal
  rules:
    - merge today's billing + payment pages (git show HEAD:… for both): same draft bindings, autocomplete, maxlengths, patterns, sameName checkbox,
      search / resolveCart, `booked` guard, CreateBooking payload, saveDone / clearDraft, stale-total, sold-out and NETWORK handling, shortcut comment
    - sections: Important info (hidden when empty; include check-in/out times) · Guest (first, last) · Contact (email, phone) · Billing · Special requests ·
      Payment (bank transfer only when configured) · terms · "Confirm booking"
    - terms: only when hotel.property.bookingTerms: <details> with the text + required checkbox "I agree to the booking terms" (unchecked on every load, not sent)
    - submit: trim required fields, await tick(), form.checkValidity() else reportValidity() — then send
    - sold out or dropped rooms → draft.notice, goto hotel page (replaceState)
    - summary sticky on lg, above the form on narrow screens
  security: PII only in the sessionStorage draft; nothing in URL; no resubmit after success
  acceptance: all behaviour of the old payment page kept (stale total shown before second confirm; Back after success cannot resubmit); Confirm blocked until terms ticked
  tests: P7; server unchanged (booking-wizard.integration.test.ts)
}

P12: {
  kind: test
  files: [src/lib/server/hotel-page.integration.test.ts, src/lib/server/maintenance/seed-content.test.ts, src/lib/server/access.integration.test.ts]
  depends_on: [P4, P5, P6, P9]   # migration 0009 applied to the test DB
  model: sonnet
  skills: [writing-and-executing-plans, vitest-testing, slice-integration-testing, verification-before-completion]
  tests:
    - upload stores derived content type for JPEG / PNG / WebP magic; SVG text → VALIDATION, no row; > MAX_PHOTO_BASE64 → VALIDATION
    - 13th photo → CONFLICT; two concurrent uploads at 11 → exactly one succeeds; hotel gallery and each room gallery count separately
    - tenant isolation: another property's roomTypeId (upload, updateRoomType) and photoId (update, delete) → NOT_FOUND; GetPhoto with wrong slug → NOT_FOUND; GetHotel shows only its own photos
    - roles: FRONT_DESK → FORBIDDEN on all four new commands
    - move earlier/later reorders; ends are no-ops; delete removes only that row
    - audit: upload row has input.imageData '[redacted]', the whole row lacks the base64 string, entityType 'photo' or 'roomType'
    - content: updatePropertySettings omitted keeps / '' clears; GetHotel returns content, today, no bankTransferDetails
    - seedDemoContent on makeProperty with the three room names: photos = DEMO_PHOTOS.length, text starts "Sample: ", second run adds 0, existing description untouched
    - seed-content.test.ts (no DB): every DEMO_PHOTOS file exists in scripts/demo-photos, sniffs image/jpeg, <= MAX_PHOTO_BYTES, is named in CREDITS.md
    - access test: count 66, public list + 'bookingEngine.hotel', 'bookingEngine.photo', EXPECTED map + 6
  acceptance: files pass; all other tests pass unmodified
}
```

## Waves

| Wave | Packages | Orchestrator steps before it |
| --- | --- | --- |
| 1 | P1, P2, P3 | — |
| 2 | P4, P5, P6 | `drizzle-kit generate --name=hotel_content`, check SQL, migrate test DB |
| 3 | P7, P8, P9 | download demo photos; `git rm -r 'src/routes/book/[property]'/{rooms,review,billing,payment}` |
| 4 | P10, P11, P12 | — |

Typecheck is only expected green after wave 4 (old pages / old Step type in between). P10 / P11 read deleted pages with `git show HEAD:<path>`.

**Hot-files:** `schema.ts` P1 · `cqrs/endpoint.ts` P3 · `audit/record.ts`, `audit-labels.ts` P4 · `seed.ts`, `package.json` P9 · `access.integration.test.ts` P12. Untouched: `server/domain/*`, `enums.ts`, `testkit.ts`, `docker-compose.yml`, nginx, `deploy/`, `(app)/+layout.svelte`.

## Temporary demo photos (orchestrator)

- Put 14 JPEGs in `scripts/demo-photos/`: `hotel-1..5.jpg`, `classic-double-1..3.jpg`, `deluxe-king-1..3.jpg`, `family-suite-1..3.jpg`.
- Free licence only (Unsplash or Pexels). Request them pre-sized from the image CDN (about 1600 px wide, JPEG, quality ~65) so each is ≤ 368640 bytes; check with `file` and `ls -l`. No recognisable people or brand names.
- `scripts/demo-photos/CREDITS.md`: table file → source page URL, author, licence, download date; line "Temporary demo photos — replace with the hotel's own".
- Downloads are untrusted data: only images go in that folder; run nothing from it.
- Committed to git (the Docker build context needs them).

Load into the already-seeded dev DB (after rebuild, which also runs migration 0009):

```sh
docker compose up -d --build
docker compose run --rm migrate node seed.mjs --content
```

Fresh DB with `SEED_DEMO=true` gets them automatically. Staging later: `build:tools` → rsync `dist-tools` → `bash scripts/ops/seed.sh --content`.

## Backward compatibility

- `staffCommand` / `readJsonBody`: optional argument only.
- `UpdatePropertySettings`: optional fields. `GetSetup`: additive. `SearchAvailability`, `CreateBooking`, `GetBookingCalendar`: unchanged.
- `Step` / `stepPath` values change: all callers are under `routes/book/**` and `wizard.test.ts` (in P7, P10, P11). Stored drafts keep the same shape.
- Old URLs `/rooms`, `/review`, `/billing`, `/payment` redirect.
- New columns have defaults or are nullable: seed, bootstrap, testkit, reset tool unaffected.

## Questions

None blocking.

## Assumptions (tell the user at the checkpoint)

- No dates chosen yet → the hotel page searches tonight → tomorrow, so prices always show. "From" = lowest nightly rate of a bookable offer.
- Terms agreement is a browser check only; acceptance is not recorded. Hidden when no terms are set.
- Photos: the browser saves JPEG ≤ 360 KB; 12 per gallery; public to anyone with the link. A deleted photo may stay in a browser cache up to a day.
- No thumbnail variants: thumbnails load the full image (lazy).
- Content is edited on the existing Setup tabs by `setup.manage` (Manager, Super admin). Room type name, rate and occupancy stay create-only.

## Deps

None.

## Verification (orchestrator)

```sh
node22() { docker run --rm -v "$PWD":/app -v pms_node_modules:/app/node_modules -w /app --network svelte-app_default -e TEST_DATABASE_URL=postgres://pms:pms@db:5432/pms_test node:22-alpine sh -c "$1"; }
node22 'npx drizzle-kit generate --name=hotel_content'      # after wave 1
node22 'npx svelte-kit sync && npx svelte-check --tsconfig ./tsconfig.json --output human'
node22 'DATABASE_URL=$TEST_DATABASE_URL npx drizzle-kit migrate && npx vitest run'
node22 'npm run build:tools && ls dist-tools/demo-photos'
docker compose up -d --build
docker compose run --rm migrate node seed.mjs --content
```

Manual, `http://localhost:8088`:
- Setup: upload a large phone photo (compressed, accepted) through nginx (proves the size chain), rename alt, reorder, delete; rename a `.svg` to `.jpg` → rejected.
- `/book/harbor-house`: gallery, book 2 rooms, change dates from a room calendar, Continue, checkout with both payment choices, done.
- Old URLs `/book/harbor-house/rooms` and `/payment` redirect.
- Photo response headers: `curl -I` shows image type, `nosniff`, sandbox CSP.
- Screenshots of hotel page and checkout at 1263 px and 390 px.

Close-out: README (`seed.sh --content`, photo limits), `pending-deploys.md` line (migration 0009, `seed.sh --content`, demo photos are temporary), Obsidian log.

## Design-review amendments (override anything above that conflicts)

- **F1 (P3):** test `publicFile` with a stub event `{url, getClientAddress}`: 200, exact bytes, content-type, `x-content-type-options: nosniff`, CSP `default-src 'none'; sandbox`, cache-control; DomainError notFound → 404 with `cache-control: no-store`. The fake handler never touches ctx.db (set DATABASE_URL in the test env if getDb() needs it).
- **F2 (P10):** room cards show "only {fewLeft} left", the unavailable reason (`offer.message`), the all-unbookable status line, and the taxNotes line under the rooms. **(P11):** summary shows taxNotes (StaySummary takes `taxNotes: string[]`).
- **F3 (P11):** a "Change rooms or dates" link to `appPath(stepPath(slug,'hotel'))`.
- **F4:** acceptance for P2, P3, P5, P6 = the behaviour their listed tests assert passes.
- **Orchestrator:** (P8) `PhotoManager` takes `photos` from `data.setup`, not the page's local `prop` copy.
