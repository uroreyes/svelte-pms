import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvailabilityOffer } from './search-availability/contract';
import { availableRooms, cartTotal, clearDraft, emptyDraft, formatCountdown, fromNightCents, isSoldOut, loadDraft, missingStep, moveCheckIn, newHoldId, parseDraft, resolveCart, saveDraft, stepPath, type Draft } from './wizard';

const EMPTY: Draft = {
	holdId: '',
	checkIn: null,
	checkOut: null,
	datesPicked: false,
	adults: 2,
	children: 0,
	roomCount: 1,
	rooms: [],
	guest: { firstName: '', lastName: '', email: '', phone: '' },
	notes: '',
	billing: { name: '', company: '', address: '', taxId: '' },
	paymentChoice: 'PAY_AT_HOTEL',
	transferChannel: null,
	notice: ''
};

const complete = (): Draft => ({
	...emptyDraft(),
	checkIn: '2030-05-01',
	checkOut: '2030-05-03',
	rooms: [{ roomTypeId: 'a', ratePlanId: null }],
	guest: { firstName: 'Ana', lastName: 'Cruz', email: 'ana@example.com', phone: '' },
	billing: { name: 'Ana Cruz', company: '', address: '1 Main St', taxId: '' },
	transferChannel: null
});

const offer = (roomTypeId: string, ratePlanId: string | null, over: Partial<AvailabilityOffer> = {}): AvailabilityOffer => ({
	key: `${roomTypeId}:${ratePlanId}`,
	roomTypeId,
	ratePlanId,
	name: roomTypeId,
	plan: { name: 'Plan', description: '', refundable: true, freeCancellationDays: null, breakfastIncluded: false, includedOccupancy: 2, extraAdultCents: 0, extraChildCents: 0 },
	maxOccupancy: 2,
	maxAdults: null,
	maxChildren: null,
	amenities: [],
	bookable: true,
	unavailableReason: null,
	message: null,
	fewLeft: null,
	maxRooms: 5,
	depositCents: 5_500,
	quote: { nights: [], subtotalCents: 10_000, taxCents: 1_000, totalCents: 11_000, taxes: [] },
	...over
});

describe('draft parsing', () => {
	it('falls back to an empty draft on missing, broken or non-object JSON', () => {
		for (const raw of [null, '', '{oops', 'null', '[]', '"text"', '{}']) expect(parseDraft(raw), String(raw)).toEqual(EMPTY);
	});

	it('keeps the valid fields of a partial or partly wrong object', () => {
		const raw = JSON.stringify({ checkIn: '2030-05-01', checkOut: 'soon', adults: 'two', children: 1, rooms: [{ bad: true }], guest: { firstName: 'Ana', email: 5 }, billing: null });
		expect(parseDraft(raw)).toEqual({ ...EMPTY, checkIn: '2030-05-01', children: 1, guest: { ...EMPTY.guest, firstName: 'Ana' } });
	});

	it('round-trips a full draft and replaces an unknown payment choice', () => {
		const draft: Draft = { ...complete(), paymentChoice: 'BANK_TRANSFER' };
		expect(parseDraft(JSON.stringify(draft))).toEqual(draft);
		expect(parseDraft(JSON.stringify({ ...draft, paymentChoice: 'CARD' })).paymentChoice).toBe('PAY_AT_HOTEL');
	});

	it('keeps a known transfer channel and drops an unknown one to null', () => {
		expect(parseDraft(JSON.stringify({ transferChannel: 'GCASH' })).transferChannel).toBe('GCASH');
		expect(parseDraft(JSON.stringify({ transferChannel: 'PAYPAL' })).transferChannel).toBeNull();
	});

	it('drops a malformed holdId to an empty string and keeps a valid one', () => {
		const id = newHoldId();
		expect(parseDraft(JSON.stringify({ holdId: 'not-a-uuid' })).holdId).toBe('');
		expect(parseDraft(JSON.stringify({ holdId: id })).holdId).toBe(id);
	});

	it('never shares mutable state between empty drafts', () => {
		emptyDraft().rooms.push({ roomTypeId: 'a', ratePlanId: null });
		emptyDraft().guest.firstName = 'Ana';
		expect(emptyDraft()).toEqual(EMPTY);
	});
});

describe('draft storage', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('falls back to memory when sessionStorage throws, per property', () => {
		const blocked = () => {
			throw new Error('blocked');
		};
		vi.stubGlobal('sessionStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
		saveDraft('one', complete());
		expect(loadDraft('one')).toEqual(complete());
		expect(loadDraft('two')).toEqual(EMPTY);
		clearDraft('one');
		expect(loadDraft('one')).toEqual(EMPTY);
	});
});

describe('step guard', () => {
	it('always opens the hotel page, and checkout once dates and a room are set', () => {
		expect(missingStep(emptyDraft(), 'hotel')).toBeNull();
		expect(missingStep(complete(), 'checkout')).toBeNull();
		expect(missingStep({ ...complete(), guest: EMPTY.guest, billing: EMPTY.billing }, 'checkout')).toBeNull();
	});

	it('sends checkout back to the hotel page without a stay of at least one night or a room', () => {
		for (const bad of [{ checkIn: null }, { checkOut: null }, { checkOut: '2030-05-01' }, { checkOut: '2030-04-30' }, { rooms: [] }]) {
			expect(missingStep({ ...complete(), ...bad }, 'checkout'), JSON.stringify(bad)).toBe('hotel');
		}
	});

	it('builds base-less step paths', () => {
		expect(stepPath('harbor-house', 'hotel')).toBe('/book/harbor-house');
		expect(stepPath('harbor-house', 'rooms')).toBe('/book/harbor-house/rooms');
		expect(stepPath('harbor-house', 'checkout')).toBe('/book/harbor-house/checkout');
		expect(stepPath('harbor-house', 'done')).toBe('/book/harbor-house/done');
	});
});

describe('stay dates', () => {
	const stay = { checkIn: '2030-05-10', checkOut: '2030-05-12' };

	it('keeps the check-out when it is still after the new check-in', () => {
		expect(moveCheckIn(stay, '2030-05-11')).toEqual({ checkIn: '2030-05-11', checkOut: '2030-05-12' });
		expect(moveCheckIn(stay, '2030-05-01')).toEqual({ checkIn: '2030-05-01', checkOut: '2030-05-12' });
	});

	it('moves the check-out to the next day when the new check-in reaches or passes it', () => {
		expect(moveCheckIn(stay, '2030-05-12')).toEqual({ checkIn: '2030-05-12', checkOut: '2030-05-13' });
		expect(moveCheckIn(stay, '2030-12-31')).toEqual({ checkIn: '2030-12-31', checkOut: '2031-01-01' });
	});

	it('moves the check-out when the stay would be longer than the hotel allows', () => {
		expect(moveCheckIn({ checkIn: '2030-05-10', checkOut: '2032-05-12' }, '2030-05-11')).toEqual({ checkIn: '2030-05-11', checkOut: '2030-05-12' });
	});
});

describe('search results', () => {
	it('lists only rooms with a rate that can be booked, in hotel order, with only those rates', () => {
		const rooms = [{ id: 'b' }, { id: 'a' }, { id: 'full' }, { id: 'no-rates' }];
		const offers = [offer('a', null), offer('a', 'closed', { bookable: false }), offer('b', null), offer('full', null, { bookable: false })];
		expect(availableRooms(rooms, offers).map((r) => [r.room.id, r.offers.map((o) => o.key)])).toEqual([
			['b', ['b:null']],
			['a', ['a:null']]
		]);
	});
});

describe('cart', () => {
	const entry = (roomTypeId: string, ratePlanId: string | null = null) => ({ roomTypeId, ratePlanId });

	it('keeps matching offers in entry order and drops unmatched or unbookable ones', () => {
		const offers = [offer('a', null), offer('b', 'p'), offer('c', null, { bookable: false })];
		const { kept, dropped } = resolveCart([entry('b', 'p'), entry('a', 'gone'), entry('c'), entry('a')], offers);
		expect(kept.map((o) => o.key)).toEqual(['b:p', 'a:null']);
		expect(dropped).toBe(2);
		expect(cartTotal(kept)).toBe(22_000);
	});

	it('counts maxRooms across the plans of one room type', () => {
		const offers = [offer('a', null, { maxRooms: 2 }), offer('a', 'p', { maxRooms: 2 })];
		const { kept, dropped } = resolveCart([entry('a'), entry('a', 'p'), entry('a')], offers);
		expect(kept.map((o) => o.key)).toEqual(['a:null', 'a:p']);
		expect(dropped).toBe(1);
	});

	it('drops the sixth room', () => {
		const { kept, dropped } = resolveCart([...Array(3).fill(entry('a')), ...Array(3).fill(entry('b'))], [offer('a', null), offer('b', null)]);
		expect(kept).toHaveLength(5);
		expect(dropped).toBe(1);
	});
});

describe('from price', () => {
	const priced = (rates: number[], bookable = true) =>
		offer('a', null, { bookable, quote: { ...offer('a', null).quote, nights: rates.map((rateCents, i) => ({ date: `2030-05-0${i + 1}`, rateCents })) } });

	it('is the lowest nightly rate over bookable offers only', () => {
		expect(fromNightCents([priced([12_000, 9_500]), priced([10_000]), priced([5_000], false)])).toBe(9_500);
	});

	it('is null when nothing can be booked', () => {
		expect(fromNightCents([])).toBeNull();
		expect(fromNightCents([priced([5_000], false)])).toBeNull();
	});
});

describe('hold id', () => {
	it('is a fresh RFC 4122 v4 UUID on every call', () => {
		const a = newHoldId();
		const b = newHoldId();
		expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(b).not.toBe(a);
	});
});

describe('countdown', () => {
	it('formats minutes and zero-padded seconds, clamping at zero', () => {
		expect(formatCountdown(600)).toBe('10:00');
		expect(formatCountdown(61)).toBe('1:01');
		expect(formatCountdown(9)).toBe('0:09');
		expect(formatCountdown(0)).toBe('0:00');
		expect(formatCountdown(-5)).toBe('0:00');
	});
});

describe('sold-out detection', () => {
	it('is true only for a conflict with a reason', () => {
		expect(isSoldOut({ code: 'CONFLICT', message: '', details: { reason: 'SOLD_OUT' } })).toBe(true);
		expect(isSoldOut({ code: 'CONFLICT', message: '', details: { totalCents: 1 } })).toBe(false);
		expect(isSoldOut({ code: 'CONFLICT', message: '' })).toBe(false);
		expect(isSoldOut({ code: 'VALIDATION', message: '', details: { reason: 'SOLD_OUT' } })).toBe(false);
	});
});
