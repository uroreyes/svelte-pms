# Hotel page + single checkout page — draft 2026-12-25, awaiting approval

**Intent:** guest booking pages laid out like a travel site (user's two reference screenshots), with our own branding and photos.

**Approaches:** (A) layout with today's data only. (B, chosen) A plus hotel content edited in Setup: photos, descriptions, policies.

## Pages
- **Hotel page** `/book/[property]` (2026-12-25: no dates bar; "Book now" opens a modal with calendar + guests, no Availability button): photo gallery; "from" price; rooms (photos, size, beds, amenities) each with rate rows and a Book button; per-room availability calendar; overview; location (address); facilities; policies. Booking up to 5 rooms: Book adds, a bottom bar shows total and Continue. Replaces the dates and rooms pages.
- **Checkout** `/book/[property]/checkout`: important info, guest, contact, billing (same-as checkbox), special requests, payment choice, terms agreement, Confirm. Sticky summary: hotel, dates, rooms, refundable or not, nights and taxes breakdown, total. Replaces review, billing and payment.
- Confirmation page unchanged.

## Content edited in Setup (manager)
- Hotel: description, facilities (list), check-in and check-out times, important info, child, extra bed and pet policies, booking terms.
- Room type: description, bed type, size (m²).
- Photos: hotel gallery and per room type; upload, order, delete; alt text. Empty sections and galleries are hidden.

## Decisions (mine)
- Photos stored in Postgres (works on Docker and on the no-Docker staging, included in DB backups, no new volume). Resized in the browser before upload; server checks type by content, size and count. JPEG/PNG/WebP only, no SVG.
- No new dependency.
- Demo seed gets temporary stock photos (licence recorded) and sample policy text marked "Sample".

## Not included
Reviews and ratings, promo codes, reward cash, card entry (needs a payment provider), map and nearby places, offers opt-in, urgency banners.
