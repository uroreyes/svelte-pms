/** Public booking calendar (bookingEngine.calendar) against a real Postgres. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { DB } from './db/client';
import { property, ratePlan, ratePlanDaily, roomInventoryDaily, roomType } from './db/schema';
import { executePublicCommand, executePublicQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { guest, makeProperty, NOW, openTestDb, TEST_DB_URL, TODAY, type Fixture } from './testkit';
import { addDays } from '$lib/shared/domain/dates';
import { GetBookingCalendar } from '$lib/features/booking-engine/get-calendar/contract';
import { getBookingCalendar } from '$lib/features/booking-engine/get-calendar/handler.server';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking } from '$lib/features/booking-engine/create-booking/handler.server';

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const DATE = '2030-03-10';
const NEXT = '2030-03-11';

const calendar = (f: Fixture, from?: string, now = NOW) => executePublicQuery(GetBookingCalendar, getBookingCalendar, { property: f.slug, from }, { db, now });
const dayOf = async (f: Fixture, date: string) => (await calendar(f)).days.find((d) => d.date === date);
const code = async (p: Promise<unknown>) => {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return (e as DomainError).code;
};
const open = (date: string, fromCents: number, minLos = 1) => ({ date, open: true, fromCents, minLos });
const shut = (date: string) => ({ date, open: false, fromCents: null, minLos: null });

/** Cheap type (1 unit, 80.00) and dear type (1 unit, 120.00). */
const twoTypes = () => makeProperty(db, [['Cheap', 8000, 1], ['Dear', 12000, 1]]);
const restrict = (roomTypeId: string, patch: { isClosed?: boolean; minLos?: number }) =>
	db.insert(roomInventoryDaily).values({ roomTypeId, date: DATE, availableCount: 1, ...patch });
const addPlan = async (f: Fixture, typeIndex: number, name: string, terms: Partial<typeof ratePlan.$inferInsert> = {}) => {
	const [row] = await db
		.insert(ratePlan)
		.values({ propertyId: f.propertyId, roomTypeId: f.types[typeIndex]!.id, name, code: name.toUpperCase(), ...terms, includedOccupancy: terms.includedOccupancy ?? 3 })
		.returning({ id: ratePlan.id });
	return row!.id;
};
const bookOut = (f: Fixture, typeIndex: number, totalCents: number) =>
	executePublicCommand(CreateBooking, createBooking, { property: f.slug, checkIn: DATE, checkOut: NEXT, rooms: [{ roomTypeId: f.types[typeIndex]!.id, adults: 1 }], guest, expectedTotalCents: totalCents }, { db, now: NOW, account: f.account });

describe.skipIf(!TEST_DB_URL)('booking calendar (integration)', () => {
	describe('range', () => {
		it('returns 62 open days from today at the cheapest base rate, tax excluded', async () => {
			const f = await twoTypes();
			const view = await calendar(f);
			expect(view.today).toBe(TODAY);
			expect(view.currency).toBe((await db.select().from(property).where(eq(property.id, f.propertyId)))[0]!.currency);
			expect(view.days).toEqual(Array.from({ length: 62 }, (_, i) => open(addDays(TODAY, i), 8000)));
		});

		it('clamps a past from to today and honours a future one', async () => {
			const f = await twoTypes();
			expect((await calendar(f, '2029-01-01')).days[0]!.date).toBe(TODAY);
			expect((await calendar(f, DATE)).days[0]!.date).toBe(DATE);
		});

		it('accepts today + 730 and rejects anything further with VALIDATION', async () => {
			const f = await twoTypes();
			expect((await calendar(f, addDays(TODAY, 730))).days).toHaveLength(62);
			expect(await code(calendar(f, addDays(TODAY, 731)))).toBe('VALIDATION');
			expect(await code(calendar(f, '9999-12-31'))).toBe('VALIDATION');
		});

		it('takes today from the property timezone', async () => {
			const f = await twoTypes();
			await db.update(property).set({ timezone: 'Asia/Manila' }).where(eq(property.id, f.propertyId));
			const view = await calendar(f, undefined, new Date('2030-03-01T20:00:00Z'));
			expect(view.today).toBe('2030-03-02');
			expect(view.days[0]!.date).toBe('2030-03-02');
		});

		it('rejects an unknown slug with NOT_FOUND', async () => {
			const p = executePublicQuery(GetBookingCalendar, getBookingCalendar, { property: 'no-such-hotel' }, { db, now: NOW });
			expect(await code(p)).toBe('NOT_FOUND');
		});
	});

	describe('availability', () => {
		it('moves to the next type when the cheapest is booked out, and closes when all are', async () => {
			const f = await twoTypes();
			await bookOut(f, 0, 8800);
			expect(await dayOf(f, DATE)).toEqual(open(DATE, 12000));
			await bookOut(f, 1, 13200);
			expect(await dayOf(f, DATE)).toEqual(shut(DATE));
			expect(await dayOf(f, NEXT)).toEqual(open(NEXT, 8000));
		});

		it('excludes a closed room night', async () => {
			const f = await twoTypes();
			await restrict(f.types[0]!.id, { isClosed: true });
			expect(await dayOf(f, DATE)).toEqual(open(DATE, 12000));
			await restrict(f.types[1]!.id, { isClosed: true });
			expect(await dayOf(f, DATE)).toEqual(shut(DATE));
		});

		it("is not affected by another property's bookings", async () => {
			const mine = await twoTypes();
			const other = await twoTypes();
			await bookOut(other, 0, 8800);
			await bookOut(other, 1, 13200);
			expect(await dayOf(mine, DATE)).toEqual(open(DATE, 8000));
		});
	});

	describe('minimum stay', () => {
		it('prices the unrestricted type when only one has an inventory minimum', async () => {
			const f = await twoTypes();
			await restrict(f.types[0]!.id, { minLos: 3 });
			expect(await dayOf(f, DATE)).toEqual(open(DATE, 12000));
		});

		it('reports the smallest minimum and stays open when every type has one', async () => {
			const f = await twoTypes();
			await restrict(f.types[0]!.id, { minLos: 3 });
			await restrict(f.types[1]!.id, { minLos: 4 });
			expect(await dayOf(f, DATE)).toEqual(open(DATE, 8000, 3));
		});

		it('ignores a cheaper long-stay plan while a one-night plan exists', async () => {
			const f = await makeProperty(db, [['Std', 10000, 1]]);
			await addPlan(f, 0, 'Flex', { isDefault: true });
			await addPlan(f, 0, 'Weekly', { adjustmentKind: 'FIXED', adjustmentValue: -3000, minLos: 7 });
			expect(await dayOf(f, DATE)).toEqual(open(DATE, 10000));
		});
	});

	describe('rate plans', () => {
		it('includes one extra adult above the included occupancy of 1', async () => {
			const f = await makeProperty(db, [['Std', 10000, 1]]);
			await addPlan(f, 0, 'Flex', { includedOccupancy: 1, extraAdultCents: 1500 });
			expect(await dayOf(f, DATE)).toEqual(open(DATE, 11500));
		});

		it('caps the default party at the max occupancy of the type', async () => {
			const f = await makeProperty(db, [['Solo', 10000, 1]]);
			await db.update(roomType).set({ baseOccupancy: 1, maxOccupancy: 1 }).where(eq(roomType.id, f.types[0]!.id));
			await addPlan(f, 0, 'Flex', { includedOccupancy: 1, extraAdultCents: 1500 });
			expect(await dayOf(f, DATE)).toEqual(open(DATE, 10000));
		});

		it('uses the exact daily rate override', async () => {
			const f = await makeProperty(db, [['Std', 10000, 1]]);
			const planId = await addPlan(f, 0, 'Flex', { adjustmentKind: 'PERCENT', adjustmentValue: -1000 });
			await db.insert(ratePlanDaily).values({ ratePlanId: planId, date: DATE, rateOverrideCents: 7777 });
			expect(await dayOf(f, DATE)).toEqual(open(DATE, 7777));
			expect(await dayOf(f, NEXT)).toEqual(open(NEXT, 9000));
		});

		it('falls back to the other plan on the date the cheaper one is stop-sold', async () => {
			const f = await makeProperty(db, [['Std', 10000, 1]]);
			await addPlan(f, 0, 'Flex', { isDefault: true });
			const saver = await addPlan(f, 0, 'Saver', { adjustmentKind: 'FIXED', adjustmentValue: -2000 });
			await db.insert(ratePlanDaily).values({ ratePlanId: saver, date: DATE, isClosed: true });
			expect(await dayOf(f, DATE)).toEqual(open(DATE, 10000));
			expect(await dayOf(f, NEXT)).toEqual(open(NEXT, 8000));
		});

		it('closes a date when every plan of every type is stop-sold', async () => {
			const f = await twoTypes();
			const ids = [await addPlan(f, 0, 'Flex'), await addPlan(f, 0, 'Saver'), await addPlan(f, 1, 'Flex')];
			await db.insert(ratePlanDaily).values(ids.map((ratePlanId) => ({ ratePlanId, date: DATE, isClosed: true })));
			expect(await dayOf(f, DATE)).toEqual(shut(DATE));
			expect(await dayOf(f, NEXT)).toEqual(open(NEXT, 8000));
		});
	});
});
