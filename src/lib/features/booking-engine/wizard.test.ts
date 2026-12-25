import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvailabilityOffer } from './search-availability/contract';
import { cartTotal, clearDraft, emptyDraft, isSoldOut, loadDraft, missingStep, parseDraft, resolveCart, saveDraft, stepPath, type Draft, type Step } from './wizard';

const EMPTY: Draft = {
	checkIn: null,
	checkOut: null,
	adults: 2,
	children: 0,
	rooms: [],
	guest: { firstName: '', lastName: '', email: '', phone: '' },
	notes: '',
	billing: { name: '', company: '', address: '', taxId: '' },
	paymentChoice: 'PAY_AT_HOTEL',
	notice: ''
};

const complete = (): Draft => ({
	...emptyDraft(),
	checkIn: '2030-05-01',
	checkOut: '2030-05-03',
	rooms: [{ roomTypeId: 'a', ratePlanId: null }],
	guest: { firstName: 'Ana', lastName: 'Cruz', email: 'ana@example.com', phone: '' },
	billing: { name: 'Ana Cruz', company: '', address: '1 Main St', taxId: '' }
});

const offer = (roomTypeId: string, ratePlanId: string | null, over: Partial<AvailabilityOffer> = {}): AvailabilityOffer => ({
	key: `${roomTypeId}:${ratePlanId}`,
	roomTypeId,
	ratePlanId,
	name: roomTypeId,
	plan: { name: 'Plan', description: '', refundable: true, freeCancellationDays: null, breakfastIncluded: false },
	maxOccupancy: 2,
	amenities: [],
	bookable: true,
	unavailableReason: null,
	message: null,
	fewLeft: null,
	maxRooms: 5,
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
	it('opens every step for a complete draft', () => {
		for (const step of ['dates', 'rooms', 'review', 'billing', 'payment'] as Step[]) expect(missingStep(complete(), step), step).toBeNull();
	});

	it('sends every later step back to dates when the stay is missing or not at least one night', () => {
		for (const bad of [{ checkIn: null }, { checkOut: null }, { checkOut: '2030-05-01' }, { checkOut: '2030-04-30' }]) {
			for (const step of ['rooms', 'review', 'billing', 'payment'] as Step[]) expect(missingStep({ ...complete(), ...bad }, step), step).toBe('dates');
		}
		expect(missingStep(emptyDraft(), 'dates')).toBeNull();
	});

	it('needs a room from review on', () => {
		const draft = { ...complete(), rooms: [] };
		expect(missingStep(draft, 'rooms')).toBeNull();
		for (const step of ['review', 'billing', 'payment'] as Step[]) expect(missingStep(draft, step), step).toBe('rooms');
	});

	it('needs each required guest and billing field for payment, ignoring blanks', () => {
		const d = complete();
		const cases: Draft[] = [
			...(['firstName', 'lastName', 'email'] as const).map((k) => ({ ...d, guest: { ...d.guest, [k]: '  ' } })),
			...(['name', 'address'] as const).map((k) => ({ ...d, billing: { ...d.billing, [k]: '  ' } }))
		];
		for (const draft of cases) {
			expect(missingStep(draft, 'payment'), JSON.stringify(draft)).toBe('billing');
			expect(missingStep(draft, 'billing')).toBeNull();
		}
	});

	it('builds base-less step paths', () => {
		expect(stepPath('harbor-house', 'dates')).toBe('/book/harbor-house');
		expect(stepPath('harbor-house', 'done')).toBe('/book/harbor-house/done');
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

describe('sold-out detection', () => {
	it('is true only for a conflict with a reason', () => {
		expect(isSoldOut({ code: 'CONFLICT', message: '', details: { reason: 'SOLD_OUT' } })).toBe(true);
		expect(isSoldOut({ code: 'CONFLICT', message: '', details: { totalCents: 1 } })).toBe(false);
		expect(isSoldOut({ code: 'CONFLICT', message: '' })).toBe(false);
		expect(isSoldOut({ code: 'VALIDATION', message: '', details: { reason: 'SOLD_OUT' } })).toBe(false);
	});
});
