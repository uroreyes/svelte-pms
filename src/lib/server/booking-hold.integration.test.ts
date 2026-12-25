/** Temporary room holds and idempotent online booking, against a real Postgres. Expiry is DB-clock. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { DB } from './db/client';
import { auditEvent, booking, bookingHold, bookingHoldRoom, channelMapping, guest as guestTable, reservation, roomInventoryDaily } from './db/schema';
import { executeCommand, executePublicCommand, executePublicQuery, executeQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { guest, makeProperty, NOW, openTestDb, TEST_DB_URL, type Fixture } from './testkit';
import { HoldRooms } from '$lib/features/booking-engine/hold-rooms/contract';
import { holdRooms, MAX_HELD_ROOMS_PER_CLIENT } from '$lib/features/booking-engine/hold-rooms/handler.server';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { SearchAvailability } from '$lib/features/booking-engine/search-availability/contract';
import { searchAvailability } from '$lib/features/booking-engine/search-availability/handler.server';
import { GetBookingCalendar } from '$lib/features/booking-engine/get-calendar/contract';
import { getBookingCalendar } from '$lib/features/booking-engine/get-calendar/handler.server';
import { GetInventoryGrid } from '$lib/features/inventory/get-inventory-grid/contract';
import { getInventoryGrid } from '$lib/features/inventory/get-inventory-grid/handler.server';
import { CreateReservation } from '$lib/features/reservations/create-reservation/contract';
import { createFrontDeskReservation } from '$lib/features/reservations/create-reservation/handler.server';
import { ModifyReservation } from '$lib/features/reservations/modify-reservation/contract';
import { modifyReservation } from '$lib/features/reservations/modify-reservation/handler.server';
import { UpsertChannelMapping } from '$lib/features/channels/upsert-mapping/contract';
import { upsertChannelMapping } from '$lib/features/channels/upsert-mapping/handler.server';
import { IngestOtaReservation } from '$lib/features/channels/ingest-ota-webhook/contract';
import { ingestOtaReservation } from '$lib/features/channels/ingest-ota-webhook/handler.server';
import { exportIcal } from '$lib/features/channels/export-ical/handler.server';
import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
import { updatePropertySettings } from '$lib/features/setup/update-property-settings/handler.server';
import { GetSetup } from '$lib/features/setup/get-setup/contract';
import { getSetup } from '$lib/features/setup/get-setup/handler.server';

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const IN = '2030-03-10';
const OUT = '2030-03-11';
const typeId = (f: Fixture, i = 0) => f.types[i]!.id;
const rooms = (f: Fixture, n: number, i = 0): string[] => Array<string>(n).fill(typeId(f, i));
const staff = (f: Fixture) => ({ db, actor: f.admin, now: NOW });

const hold = (f: Fixture, holdId: string, roomTypeIds: string[], o: { clientKey?: string; checkIn?: string; checkOut?: string; now?: Date } = {}) =>
	executePublicCommand(HoldRooms, holdRooms, { property: f.slug, holdId, checkIn: o.checkIn ?? IN, checkOut: o.checkOut ?? OUT, roomTypeIds }, { db, now: o.now ?? NOW, clientKey: o.clientKey });
const book = (f: Fixture, over: { holdId?: string; notes?: string; expectedTotalCents?: number } = {}) =>
	executePublicCommand(CreateBooking, createBooking, { property: f.slug, checkIn: IN, checkOut: OUT, rooms: [{ roomTypeId: typeId(f), adults: 1 }], guest, expectedTotalCents: 11000, ...over }, { db, now: NOW, account: f.account });

async function failure(p: Promise<unknown>): Promise<DomainError> {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return e as DomainError;
}
const soldOut = async (p: Promise<unknown>) => expect(await failure(p)).toMatchObject({ code: 'CONFLICT', details: { reason: 'SOLD_OUT' } });
/** 'OK' or the DomainError code of each settled call. */
const codes = (rs: PromiseSettledResult<unknown>[]) => rs.map((r) => (r.status === 'fulfilled' ? 'OK' : r.reason instanceof DomainError ? r.reason.code : String(r.reason))).sort();

const expire = (holdId: string) => db.update(bookingHold).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(bookingHold.id, holdId));
const holdRow = async (holdId: string) => (await db.select().from(bookingHold).where(eq(bookingHold.id, holdId)))[0];
const held = async (holdId: string) =>
	(await db.select().from(bookingHoldRoom).where(eq(bookingHoldRoom.holdId, holdId))).map((r) => [r.roomTypeId, r.quantity]);
const sold = async (f: Fixture, i = 0) => (await db.select().from(roomInventoryDaily).where(eq(roomInventoryDaily.roomTypeId, typeId(f, i)))).map((r) => r.soldCount);
const bookings = async (f: Fixture) => (await db.select().from(booking).where(eq(booking.propertyId, f.propertyId))).length;
const audits = async (f: Fixture, command: string) => (await db.select().from(auditEvent).where(eq(auditEvent.propertyId, f.propertyId))).filter((e) => e.command === command);
const one = () => makeProperty(db, [['Std', 10000, 1]]);

describe.skipIf(!TEST_DB_URL)('holding the last room', () => {
	it('blocks other guests without touching sold_count, and stays open to its owner', async () => {
		const f = await one();
		const mine = randomUUID();
		expect(await hold(f, mine, rooms(f, 1))).toMatchObject({ renewed: false, bookedCode: null });
		expect(await sold(f)).toEqual([0]);
		await soldOut(hold(f, randomUUID(), rooms(f, 1)));
		await soldOut(book(f));

		const offer = async (holdId?: string) =>
			(await executePublicQuery(SearchAvailability, searchAvailability, { property: f.slug, checkIn: IN, checkOut: OUT, adults: '1', holdId }, { db, now: NOW })).offers[0];
		expect(await offer()).toMatchObject({ bookable: false, unavailableReason: 'SOLD_OUT', maxRooms: 0 });
		expect(await offer(mine)).toMatchObject({ bookable: true, maxRooms: 1, fewLeft: 1 });

		const open = async (holdId?: string) =>
			(await executePublicQuery(GetBookingCalendar, getBookingCalendar, { property: f.slug, from: IN, holdId }, { db, now: NOW })).days[0]?.open;
		expect(await open()).toBe(false);
		expect(await open(mine)).toBe(true);

		const grid = await executeQuery(GetInventoryGrid, getInventoryGrid, { month: '2030-03' }, staff(f));
		expect(grid.roomTypes[0]!.cells.find((c) => c.date === IN)).toMatchObject({ soldCount: 0, heldCount: 1, remaining: 0 });
		expect(grid.roomTypes[0]!.cells.find((c) => c.date === OUT)).toMatchObject({ heldCount: 0, remaining: 1 });
		expect(await audits(f, 'bookingEngine.hold')).toHaveLength(0);
	});

	it('blocks front desk create and modify', async () => {
		const f = await one();
		const later = await executeCommand(CreateReservation, createFrontDeskReservation, { roomTypeId: typeId(f), checkIn: '2030-03-20', checkOut: '2030-03-21', adults: 1, guest }, staff(f));
		await hold(f, randomUUID(), rooms(f, 1));
		expect((await failure(executeCommand(CreateReservation, createFrontDeskReservation, { roomTypeId: typeId(f), checkIn: IN, checkOut: OUT, adults: 1, guest }, staff(f)))).code).toBe('CONFLICT');
		expect((await failure(executeCommand(ModifyReservation, modifyReservation, { reservationId: later.reservationId, checkIn: IN, checkOut: OUT }, staff(f)))).code).toBe('CONFLICT');
		const [r] = await db.select().from(reservation).where(eq(reservation.id, later.reservationId));
		expect(r!.checkIn).toBe('2030-03-20');
	});

	it('still accepts an OTA sale as not overbooked, shows no iCal block, and then refuses the holder', async () => {
		const f = await one();
		const { mappingId } = await executeCommand(UpsertChannelMapping, upsertChannelMapping, { roomTypeId: typeId(f), channelName: 'AGODA', externalRoomId: f.slug }, staff(f));
		const [m] = await db.select().from(channelMapping).where(eq(channelMapping.id, mappingId));
		const holdId = randomUUID();
		await hold(f, holdId, rooms(f, 1));
		expect(await exportIcal(db, m!.exportToken, NOW)).not.toContain('BEGIN:VEVENT');

		const ota = await executePublicCommand(IngestOtaReservation, ingestOtaReservation,
			{ event: 'NEW', channel: 'AGODA', externalReservationId: randomUUID(), externalRoomId: f.slug, checkIn: IN, checkOut: OUT, adults: 1, guest }, { db, now: NOW });
		expect(ota).toMatchObject({ outcome: 'CREATED', overbooked: false });
		await soldOut(book(f, { holdId }));
		expect(await sold(f)).toEqual([1]);
		expect(await bookings(f)).toBe(0);
	});
});

describe.skipIf(!TEST_DB_URL)('races for the last room', () => {
	it('two holds: exactly one wins', async () => {
		for (let i = 0; i < 5; i++) {
			const f = await one();
			const rs = await Promise.allSettled([hold(f, randomUUID(), rooms(f, 1)), hold(f, randomUUID(), rooms(f, 1))]);
			expect(codes(rs)).toEqual(['CONFLICT', 'OK']);
			expect((await db.select().from(bookingHoldRoom).where(eq(bookingHoldRoom.roomTypeId, typeId(f))))).toHaveLength(1);
		}
	});

	it('hold against a booking without holdId: exactly one wins', async () => {
		for (let i = 0; i < 5; i++) {
			const f = await one();
			const [h, b] = await Promise.allSettled([hold(f, randomUUID(), rooms(f, 1)), book(f)]);
			expect(codes([h, b])).toEqual(['CONFLICT', 'OK']);
			const holds = (await db.select().from(bookingHoldRoom).where(eq(bookingHoldRoom.roomTypeId, typeId(f)))).length;
			expect(holds + (await bookings(f))).toBe(1);
		}
	});
});

describe.skipIf(!TEST_DB_URL)('changing a hold', () => {
	it('is idempotent, sequentially and concurrently', async () => {
		const f = await makeProperty(db, [['Std', 10000, 2]]);
		const id = randomUUID();
		await Promise.all([hold(f, id, rooms(f, 2)), hold(f, id, rooms(f, 2)), hold(f, id, rooms(f, 2))]);
		const first = await holdRow(id);
		expect((await hold(f, id, rooms(f, 2))).renewed).toBe(false);
		expect((await holdRow(id))!.expiresAt).toEqual(first!.expiresAt);
		expect(await held(id)).toEqual([[typeId(f), 2]]);
	});

	it('swaps room types, releases on [] without restarting the timer, and keeps the old hold on failure', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1], ['Dlx', 20000, 1]]);
		const id = randomUUID();
		await hold(f, id, rooms(f, 1));
		const { expiresAt } = (await holdRow(id))!;
		await hold(f, id, rooms(f, 1, 1));
		expect(await held(id)).toEqual([[typeId(f, 1), 1]]);
		await hold(f, randomUUID(), rooms(f, 1)); // Std was released

		await soldOut(hold(f, id, [typeId(f, 1), typeId(f)], { checkOut: '2030-03-12' }));
		await soldOut(hold(f, id, rooms(f, 2, 1)));
		expect(await held(id)).toEqual([[typeId(f, 1), 1]]);
		expect(await holdRow(id)).toMatchObject({ checkOut: OUT, expiresAt });

		expect(await hold(f, id, [])).toEqual({ expiresInSeconds: null, renewed: false, bookedCode: null });
		expect(await held(id)).toEqual([]);
		expect((await hold(f, id, rooms(f, 1, 1))).renewed).toBe(false);
		expect((await holdRow(id))!.expiresAt).toEqual(expiresAt);
	});

	it('refuses a check-in too far ahead before touching inventory', async () => {
		const f = await one();
		const id = randomUUID();
		expect((await failure(hold(f, id, rooms(f, 1), { checkIn: '9999-12-30', checkOut: '9999-12-31' }))).code).toBe('VALIDATION');
		// near check-in, absurd check-out: rejected by the night limit, without building millions of dates
		expect((await failure(hold(f, id, rooms(f, 1), { checkOut: '9999-12-31' }))).message).toContain('limited to');
		expect(await sold(f)).toEqual([]);
		expect(await holdRow(id)).toBeUndefined();
	});

	it('is scoped to the property', async () => {
		const a = await one();
		const b = await one();
		const id = randomUUID();
		expect((await failure(hold(a, randomUUID(), rooms(b, 1)))).code).toBe('NOT_FOUND');
		await hold(a, id, rooms(a, 1));
		expect((await failure(hold(b, id, rooms(b, 1)))).code).toBe('NOT_FOUND');
		expect(await failure(book(b, { holdId: id }))).toMatchObject({ code: 'CONFLICT', details: { expired: true } });
		await hold(b, id, []);
		expect(await held(id)).toEqual([[typeId(a), 1]]);
	});
});

describe.skipIf(!TEST_DB_URL)('expiry and duration', () => {
	it('frees the room, refuses the stale booking and renews only while the room is free', async () => {
		const f = await one();
		const mine = randomUUID();
		const other = randomUUID();
		await hold(f, mine, rooms(f, 1));
		await expire(mine);
		expect(await failure(book(f, { holdId: mine }))).toMatchObject({ code: 'CONFLICT', details: { expired: true } });
		expect(await bookings(f)).toBe(0);
		expect(await db.select().from(guestTable).where(eq(guestTable.propertyId, f.propertyId))).toHaveLength(0);

		expect(await hold(f, mine, rooms(f, 1))).toMatchObject({ renewed: true });
		await expire(mine);
		await hold(f, other, rooms(f, 1));
		await soldOut(hold(f, mine, rooms(f, 1)));
	});

	it('defaults to 10 minutes, follows the property setting, and rejects 0, 61 and FRONT_DESK', async () => {
		const f = await makeProperty(db, [['Std', 10000, 3]]);
		const seconds = async () => (await hold(f, randomUUID(), rooms(f, 1))).expiresInSeconds!;
		const dflt = await seconds();
		expect(dflt).toBeGreaterThan(595);
		expect(dflt).toBeLessThanOrEqual(600);

		const save = (holdMinutes: number, actor = f.admin) =>
			executeCommand(UpdatePropertySettings, updatePropertySettings, { name: 'P', address: '', currency: 'PHP', timezone: 'UTC', roomPostingMode: 'NIGHTLY', holdMinutes }, { db, actor, now: NOW });
		await save(1);
		expect((await executeQuery(GetSetup, getSetup, {}, staff(f))).property.holdMinutes).toBe(1);
		const short = await seconds();
		expect(short).toBeGreaterThan(55);
		expect(short).toBeLessThanOrEqual(60);

		expect((await failure(save(0))).code).toBe('VALIDATION');
		expect((await failure(save(61))).code).toBe('VALIDATION');
		expect((await failure(save(5, { ...f.admin, role: 'FRONT_DESK' }))).code).toBe('FORBIDDEN');
		expect((await executeQuery(GetSetup, getSetup, {}, staff(f))).property.holdMinutes).toBe(1);
	});
});

describe.skipIf(!TEST_DB_URL)('booking with a hold', () => {
	it('books once across concurrent, sequential and post-expiry replays', async () => {
		const f = await one();
		const holdId = randomUUID();
		await hold(f, holdId, rooms(f, 1));
		const rs = await Promise.all([1, 2, 3].map(() => book(f, { holdId })));
		expect(rs.filter((r) => r.replayed)).toHaveLength(2);
		const ack = rs.find((r) => !r.replayed)!;
		await expire(holdId);
		expect(await book(f, { holdId })).toEqual({ ...ack, replayed: true });
		for (const r of rs) expect(r).toMatchObject({ confirmationCode: ack.confirmationCode, totalCents: 11000, rooms: ack.rooms });

		expect(await failure(book(f, { holdId, notes: 'x' }))).toMatchObject({ code: 'CONFLICT', details: { bookedCode: ack.confirmationCode } });
		const past = await hold(f, holdId, rooms(f, 1), { now: new Date('2030-04-01T12:00:00Z') });
		expect(past).toEqual({ expiresInSeconds: null, renewed: false, bookedCode: ack.confirmationCode });

		expect(await bookings(f)).toBe(1);
		expect(await held(holdId)).toEqual([]);
		expect(await sold(f)).toEqual([1]);
		expect(await audits(f, 'bookingEngine.book')).toHaveLength(1);
	});

	it('rolls back a price mismatch and leaves the hold usable', async () => {
		const f = await one();
		const holdId = randomUUID();
		await hold(f, holdId, rooms(f, 1));
		expect(await failure(book(f, { holdId, expectedTotalCents: 1 }))).toMatchObject({ code: 'CONFLICT', details: { totalCents: 11000 } });
		expect(await bookings(f)).toBe(0);
		expect(await held(holdId)).toEqual([[typeId(f), 1]]);
		expect(await audits(f, 'bookingEngine.book')).toHaveLength(0);
		expect((await book(f, { holdId })).replayed).toBeUndefined();
	});
});

describe.skipIf(!TEST_DB_URL)('per-client cap', () => {
	const many = () => makeProperty(db, [['Std', 10000, 40]]);
	const key = () => randomUUID();

	it(`allows ${MAX_HELD_ROOMS_PER_CLIENT} rooms per address, refuses the next, and does not affect other addresses`, async () => {
		expect(MAX_HELD_ROOMS_PER_CLIENT).toBe(10);
		const f = await many();
		const a = key();
		const first = randomUUID();
		await hold(f, first, rooms(f, 5), { clientKey: a });
		await hold(f, randomUUID(), rooms(f, 5), { clientKey: a });
		const id = randomUUID();
		expect((await failure(hold(f, id, rooms(f, 1), { clientKey: a }))).code).toBe('RATE_LIMITED');
		expect(await holdRow(id)).toBeUndefined();
		await hold(f, first, rooms(f, 5), { clientKey: a }); // own rooms are not counted twice
		await hold(f, id, rooms(f, 1), { clientKey: key() });
		expect((await holdRow(first))!.clientHash).not.toContain(a);
	});

	it('cannot be raced', async () => {
		const f = await many();
		const a = key();
		const rs = await Promise.allSettled([1, 2, 3, 4].map(() => hold(f, randomUUID(), rooms(f, 5), { clientKey: a })));
		expect(codes(rs)).toEqual(['OK', 'OK', 'RATE_LIMITED', 'RATE_LIMITED']);
	});

	it('follows the latest caller, so creating from one address and enlarging from another does not evade it', async () => {
		const f = await many();
		const [a, b] = [key(), key()];
		await hold(f, randomUUID(), rooms(f, 5), { clientKey: b });
		await hold(f, randomUUID(), rooms(f, 4), { clientKey: b });
		const moved = randomUUID();
		await hold(f, moved, rooms(f, 1), { clientKey: a });
		const fromA = (await holdRow(moved))!.clientHash;
		expect((await failure(hold(f, moved, rooms(f, 2), { clientKey: b }))).code).toBe('RATE_LIMITED');
		expect((await holdRow(moved))!.clientHash).toBe(fromA);

		await hold(f, moved, rooms(f, 1), { clientKey: b });
		expect((await holdRow(moved))!.clientHash).not.toBe(fromA);
		expect((await failure(hold(f, randomUUID(), rooms(f, 1), { clientKey: b }))).code).toBe('RATE_LIMITED');
	});
});
