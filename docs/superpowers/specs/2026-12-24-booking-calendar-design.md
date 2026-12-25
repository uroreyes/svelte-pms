# Booking calendar (public booking engine) — approved 2026-12-24

**Intent:** guests see open and fully booked nights before searching (Agoda-like).

**Approaches:** (A, chosen) one public read slice + own Svelte calendar component. (B) date-picker library — rejected: sold-out, check-out and MinLOS rules need customising anyway. (C) property-wide disable without a new query — impossible, search only answers for one stay.

**Design**
- Calendar replaces the two date inputs on `/book/[property]`. Two months on desktop, one on phone. Click check-in, then check-out; rooms load as today.
- New public query (rate limited): per date — open/fully booked, lowest "from" price, MinLOS. Server supplies the property's business date (fixes the UTC "today" bug).
- A date is open if ANY room type has a free, not-closed room.
- Past and fully booked nights cannot be picked; a fully booked night can be a check-out day.
- MinLOS shown on the date; shorter check-outs disabled.
- Price = lowest nightly room price across bookable plans, before taxes, default party.
- A range may still fail when no single room type is free every night: search results say so.
- Keyboard accessible; sold-out not conveyed by colour alone.

**Non-goals:** promo codes, photos, per-room guest counts, payments. No schema change, no new dependency.
