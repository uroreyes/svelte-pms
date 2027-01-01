/** Booking wizard state shared by the /book pages. Holds guest PII: sessionStorage only, never localStorage, cookies or URLs. */
import { z } from 'zod';
import type { ApiError } from '$lib/shared/cqrs/contract';
import { MAX_STAY_NIGHTS } from '$lib/shared/domain/availability';
import { addDays, diffDays, isIsoDate, type IsoDate } from '$lib/shared/domain/dates';
import { BOOKING_PAYMENT_CHOICES, TRANSFER_CHANNELS, type BookingPaymentChoice, type TransferChannel } from '$lib/shared/domain/enums';
import type { NightRate } from '$lib/shared/domain/money';
import type { CreatedBooking } from './create-booking/contract';
import type { AvailabilityOffer } from './search-availability/contract';

export type Step = 'hotel' | 'checkout';

export interface CartEntry {
	roomTypeId: string;
	ratePlanId: string | null;
}

export interface Draft {
	/** Client-generated booking session id; keys the room hold and the booking. '' until the first hold. */
	holdId: string;
	checkIn: string | null;
	checkOut: string | null;
	/** The guest chose these dates; false while they are only tonight's starting value. */
	datesPicked: boolean;
	/** Party per room. */
	adults: number;
	children: number;
	/** Rooms asked for in the stay bar; only a starting value for the booking dialog. */
	roomCount: number;
	rooms: CartEntry[];
	guest: { firstName: string; lastName: string; email: string; phone: string };
	notes: string;
	billing: { name: string; company: string; address: string; taxId: string };
	paymentChoice: BookingPaymentChoice;
	/** GCash or bank; only sent with BANK_TRANSFER. */
	transferChannel: TransferChannel | null;
	/** One-shot message shown with the rooms. */
	notice: string;
}

export interface DoneRecord {
	booking: CreatedBooking;
	checkIn: string;
	checkOut: string;
	nights: number;
	currency: string;
	/** Records saved by an older version lack `nights`. */
	rooms: { name: string; planName: string; nights?: NightRate[] }[];
	guestName: string;
	paymentChoice: BookingPaymentChoice;
	/** How to pay by transfer; null when paying at the hotel. Records saved by an older version lack it. */
	transfer: { channel: TransferChannel; email: string; qrId: string | null; details: string | null } | null;
	/** Amount to deposit now; null when paying at the hotel. */
	depositCents: number | null;
}

const MAX_ROOMS = 5;

const text = z.string().catch('');
const date = z.string().refine(isIsoDate).nullable().catch(null);
const guest = z.object({ firstName: text, lastName: text, email: text, phone: text });
const billing = z.object({ name: text, company: text, address: text, taxId: text });

/** Every field falls back on its own, so one bad value never loses the rest of the draft. */
const draftSchema = z.object({
	holdId: z.uuid().catch(''),
	checkIn: date,
	checkOut: date,
	datesPicked: z.boolean().catch(false),
	adults: z.number().int().min(1).max(20).catch(2),
	children: z.number().int().min(0).max(20).catch(0),
	roomCount: z.number().int().min(1).max(MAX_ROOMS).catch(1),
	rooms: z.array(z.object({ roomTypeId: z.string(), ratePlanId: z.string().nullable() })).catch(() => []),
	guest: guest.catch(() => guest.parse({})),
	notes: text,
	billing: billing.catch(() => billing.parse({})),
	paymentChoice: z.enum(BOOKING_PAYMENT_CHOICES).catch('PAY_AT_HOTEL'),
	transferChannel: z.enum(TRANSFER_CHANNELS).nullable().catch(null),
	notice: text
});

export function emptyDraft(): Draft {
	return draftSchema.parse({});
}

export { randomUuid as newHoldId } from '$lib/shared/domain/uuid';

/** 600 → '10:00', 61 → '1:01', 0 or less → '0:00'. */
export function formatCountdown(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function parseDraft(raw: string | null): Draft {
	try {
		return draftSchema.parse(JSON.parse(raw ?? '{}'));
	} catch {
		return emptyDraft();
	}
}

/** Used only while sessionStorage is blocked or full. */
const memory = new Map<string, string>();

function read(key: string): string | null {
	const held = memory.get(key);
	if (held !== undefined) return held;
	try {
		return sessionStorage.getItem(key);
	} catch {
		return null;
	}
}

function write(key: string, value: string): void {
	try {
		sessionStorage.setItem(key, value);
		memory.delete(key);
	} catch {
		memory.set(key, value);
	}
}

function remove(key: string): void {
	memory.delete(key);
	try {
		sessionStorage.removeItem(key);
	} catch {
		// storage blocked: the value was only in memory
	}
}

const draftKey = (slug: string) => `pms.booking.${slug}`;
const doneKey = (slug: string) => `pms.booking.${slug}.done`;

export function loadDraft(slug: string): Draft {
	return parseDraft(read(draftKey(slug)));
}

export function saveDraft(slug: string, draft: Draft): void {
	write(draftKey(slug), JSON.stringify(draft));
}

export function clearDraft(slug: string): void {
	remove(draftKey(slug));
}

export function loadDone(slug: string): DoneRecord | null {
	try {
		return JSON.parse(read(doneKey(slug)) ?? 'null') as DoneRecord | null;
	} catch {
		return null;
	}
}

export function saveDone(slug: string, record: DoneRecord): void {
	write(doneKey(slug), JSON.stringify(record));
}

export function clearDone(slug: string): void {
	remove(doneKey(slug));
}

/** First earlier step that still lacks data, or null when `step` may open. */
export function missingStep(draft: Draft, step: Step): Step | null {
	if (step === 'hotel') return null;
	const ready = draft.checkIn && draft.checkOut && draft.checkOut > draft.checkIn && draft.rooms.length > 0;
	return ready ? null : 'hotel';
}

/** Base-less path: wrap in `appPath()` before navigating. */
export function stepPath(slug: string, step: Step | 'rooms' | 'done'): string {
	return step === 'hotel' ? `/book/${slug}` : `/book/${slug}/${step}`;
}

/** A new check-in keeps the check-out while the stay stays valid; otherwise the stay becomes one night. */
export function moveCheckIn(stay: { checkIn: IsoDate; checkOut: IsoDate }, checkIn: IsoDate): { checkIn: IsoDate; checkOut: IsoDate } {
	const nights = diffDays(checkIn, stay.checkOut);
	return { checkIn, checkOut: nights >= 1 && nights <= MAX_STAY_NIGHTS ? stay.checkOut : addDays(checkIn, 1) };
}

/** Rooms with at least one rate that can be booked, each with only those rates. */
export function availableRooms<R extends { id: string }>(rooms: readonly R[], offers: readonly AvailabilityOffer[]): { room: R; offers: AvailabilityOffer[] }[] {
	return rooms.map((room) => ({ room, offers: offers.filter((o) => o.roomTypeId === room.id && o.bookable) })).filter((r) => r.offers.length > 0);
}

/** Match the cart against fresh offers, dropping what can no longer be booked. */
export function resolveCart(rooms: CartEntry[], offers: AvailabilityOffer[]): { kept: AvailabilityOffer[]; dropped: number } {
	const kept: AvailabilityOffer[] = [];
	for (const entry of rooms) {
		const offer = offers.find((o) => o.roomTypeId === entry.roomTypeId && o.ratePlanId === entry.ratePlanId);
		if (!offer?.bookable || kept.length >= MAX_ROOMS) continue;
		if (kept.filter((k) => k.roomTypeId === offer.roomTypeId).length < offer.maxRooms) kept.push(offer);
	}
	return { kept, dropped: rooms.length - kept.length };
}

export function cartTotal(offers: AvailabilityOffer[]): number {
	return offers.reduce((sum, o) => sum + o.quote.totalCents, 0);
}

export function cartDeposit(offers: AvailabilityOffer[]): number {
	return offers.reduce((sum, o) => sum + o.depositCents, 0);
}

/** Lowest nightly rate among bookable offers, or null when nothing can be booked. */
export function fromNightCents(offers: AvailabilityOffer[]): number | null {
	const rates = offers.filter((o) => o.bookable).flatMap((o) => o.quote.nights.map((n) => n.rateCents));
	return rates.length ? Math.min(...rates) : null;
}

/** Inventory conflicts carry `details.reason`; a stale total carries `details.totalCents`. */
export function isSoldOut(error: ApiError): boolean {
	const details = error.details as { reason?: unknown } | null | undefined;
	return error.code === 'CONFLICT' && typeof details?.reason === 'string';
}
