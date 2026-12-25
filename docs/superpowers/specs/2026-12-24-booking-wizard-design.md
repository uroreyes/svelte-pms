# Multi-page booking flow — approved 2026-12-24

**Intent:** guests check everything before committing.

**Approaches:** (A, chosen) separate routes, one commit at the end, payment CHOICE only (PAY_AT_HOTEL | BANK_TRANSFER). (B) real online payment — deferred (PR-12); keep payment its own step so it can slot in. (single page with steps) — rejected: user asked for multiple pages.

**Pages under /book/[property]**
1. Dates: check-in, check-out (plain date pickers, no big calendar) and guest count.
2. Rooms available for those dates.
3. Picking a room opens that ROOM TYPE's availability calendar (reuse BookingCalendar, filtered per type). Changing dates applies to the whole booking; rooms already chosen are re-checked.
4. Read-only review of all details, button to check out.
5. Billing: guest details, special requests, billing name, address, tax ID (company optional).
6. Payment: pay at hotel or bank transfer (show hotel's bank details + booking code as reference), confirm. Then the confirmation.

**Rules**
- Multi-room (up to 5) stays supported. Server re-quotes and rejects stale totals at confirm, as today.
- No inventory hold between pages; sold-out at confirm sends the guest back to rooms with a message.
- State survives refresh and back button (browser session storage); no personal data in URLs. Opening a later step without earlier data redirects to the first missing step.
- Billing details and payment choice are saved with the booking (schema change), visible to staff on the reservation, and prefill the folio's company/tax/address billing fields.
- Manager edits bank transfer details in Setup. If none set, bank transfer is not offered.
- No money is recorded; staff post the payment to the folio when received.
- Billing fields and bank details are treated as PII / sensitive in the audit log (redaction).

**Non-goals:** online payment, emails, captcha, self-service cancel, per-room guest counts, room photos.
