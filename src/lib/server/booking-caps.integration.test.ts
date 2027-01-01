/** Online booking cap: at most 3 upcoming unpaid bookings per guest account or contact email. Real Postgres. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asc, eq, inArray } from 'drizzle-orm';
import type { DB } from './db/client';
import { auditEvent, booking, guest as guestTable, guestAccount, reservation, roomInventoryDaily } from './db/schema';
import { executeCommand, executePublicCommand } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { guest, makeProperty, NOW, openTestDb, TEST_DB_URL, TEST_PII_KEYRING, TODAY, type Fixture } from './testkit';
import type { GuestAccount } from './auth/guest-session';
import { addDays } from '$lib/shared/domain/dates';
import { HoldRooms } from '$lib/features/booking-engine/hold-rooms/contract';
import { holdRooms } from '$lib/features/booking-engine/hold-rooms/handler.server';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking, makeCreateBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { ConfirmTransfer } from '$lib/features/reservations/confirm-transfer/contract';
import { confirmTransfer } from '$lib/features/reservations/confirm-transfer/handler.server';
import { CancelReservation } from '$lib/features/reservations/cancel-reservation/contract';
import { cancelReservationHandler } from '$lib/features/reservations/cancel-reservation/handler.server';
import { CheckIn } from '$lib/features/front-desk/check-in/contract';
import { makeCheckIn } from '$lib/features/front-desk/check-in/handler.server';
import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
import { updatePropertySettings } from '$lib/features/setup/update-property-settings/handler.server';

const checkInHandler = makeCheckIn(() => TEST_PII_KEYRING);

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const DATE = '2030-03-10';
/** One night of Std: 100.00 + 10% tax. */
const NIGHT = 11000;
const LIMIT = 'You have reached the limit of upcoming unpaid bookings. Please contact the front desk to book more.';

/** One Std room type with plenty of stock, so only the cap can refuse a booking. Offers bank transfer. */
async function hotel(units = 10): Promise<Fixture> {
	const f = await makeProperty(db, [['Std', 10000, units]]);
	await executeCommand(
		UpdatePropertySettings,
		updatePropertySettings,
		{ name: 'Hotel', address: '', currency: 'USD', timezone: 'UTC', roomPostingMode: 'NIGHTLY', paymentEmail: 'pay@hotel.test', bankTransferDetails: 'Acme 0099' },
		{ db, actor: f.admin, now: NOW }
	);
	return f;
}

/** A further signed-in guest of the same property. */
async function addAccount(f: Fixture): Promise<GuestAccount> {
	const email = `guest-${randomUUID().slice(0, 8)}@${f.slug}.test`;
	const [row] = await db
		.insert(guestAccount)
		.values({ propertyId: f.propertyId, email, firstName: guest.firstName, lastName: guest.lastName, passwordHash: 'x' })
		.returning({ id: guestAccount.id });
	return { ...f.account, accountId: row!.id, email };
}

interface BookOptions {
	account?: GuestAccount;
	email?: string;
	rooms?: number;
	checkIn?: string;
	now?: Date;
	transfer?: boolean;
	holdId?: string;
	limit?: number;
}
function book(f: Fixture, { account = f.account, email = guest.email, rooms = 1, checkIn = DATE, now = NOW, transfer = false, holdId, limit }: BookOptions = {}) {
	return executePublicCommand(
		CreateBooking,
		limit ? makeCreateBooking(limit) : createBooking,
		{
			property: f.slug,
			holdId,
			checkIn,
			checkOut: addDays(checkIn, 1),
			rooms: Array.from({ length: rooms }, () => ({ roomTypeId: f.types[0]!.id, adults: 1 })),
			guest: { ...guest, email },
			...(transfer ? { paymentChoice: 'BANK_TRANSFER', transferChannel: 'BANK' } : {}),
			expectedTotalCents: rooms * NIGHT
		},
		{ db, now, account }
	);
}

/** Books and returns the booking's reservation ids. */
async function booked(f: Fixture, options: BookOptions = {}): Promise<string[]> {
	const ack = await book(f, options);
	const rows = await db
		.select({ id: reservation.id })
		.from(reservation)
		.innerJoin(booking, eq(booking.id, reservation.bookingId))
		.where(eq(booking.confirmationCode, ack.confirmationCode));
	return rows.map((r) => r.id);
}

const bookThree = async (f: Fixture, options: BookOptions = {}) => {
	const out: string[][] = [];
	for (let i = 0; i < 3; i++) out.push(await booked(f, options));
	return out;
};

const failure = async (p: Promise<unknown>) => {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return e as DomainError;
};
const expectCapped = async (p: Promise<unknown>) => {
	const e = await failure(p);
	expect([e.code, e.message]).toEqual(['CONFLICT', LIMIT]);
};

const bookingsOf = (f: Fixture) => db.select().from(booking).where(eq(booking.propertyId, f.propertyId));
const sold = async (f: Fixture) =>
	(
		await db
			.select()
			.from(roomInventoryDaily)
			.where(inArray(roomInventoryDaily.roomTypeId, f.types.map((t) => t.id)))
			.orderBy(asc(roomInventoryDaily.date))
	).map((r) => [r.date, r.soldCount]);
/** Everything a booking writes. */
const written = async (f: Fixture) => ({
	bookings: (await bookingsOf(f)).length,
	reservations: (await db.select().from(reservation).where(eq(reservation.propertyId, f.propertyId))).length,
	guests: (await db.select().from(guestTable).where(eq(guestTable.propertyId, f.propertyId))).length,
	sold: await sold(f),
	audits: (await db.select().from(auditEvent).where(eq(auditEvent.propertyId, f.propertyId))).length
});

/** Settles the race and returns the accepted count; every refusal must be the cap. */
async function race(attempts: Promise<unknown>[]): Promise<number> {
	const results = await Promise.allSettled(attempts);
	for (const r of results) {
		if (r.status !== 'rejected') continue;
		expect(r.reason).toBeInstanceOf(DomainError);
		expect([(r.reason as DomainError).code, (r.reason as DomainError).message]).toEqual(['CONFLICT', LIMIT]);
	}
	return results.filter((r) => r.status === 'fulfilled').length;
}

describe.skipIf(!TEST_DB_URL)('booking caps (integration)', () => {
	describe('the limit', () => {
		it('accepts three pay-at-hotel bookings and refuses the fourth, writing nothing', async () => {
			const f = await hotel();
			await bookThree(f);
			const before = await written(f);
			expect(before).toMatchObject({ bookings: 3, reservations: 3, guests: 3, sold: [[DATE, 3]] });
			await expectCapped(book(f));
			expect(await written(f)).toEqual(before);
		});

		it('follows a raised local limit, for transfers too', async () => {
			const f = await hotel();
			for (let i = 0; i < 4; i++) await booked(f, { transfer: true, limit: 5 });
			await booked(f, { limit: 5 });
			await expectCapped(book(f, { limit: 5 }));
			await expectCapped(book(f));
		});

		it('counts a multi-room booking once', async () => {
			const f = await hotel();
			await bookThree(f, { rooms: 2 });
			await expectCapped(book(f));
			expect(await sold(f)).toEqual([[DATE, 6]]);
		});

		it('counts awaiting-transfer and pay-at-hotel bookings together', async () => {
			const f = await hotel();
			await booked(f, { transfer: true });
			await booked(f, { transfer: true });
			await booked(f);
			await expectCapped(book(f));

			const g = await hotel();
			await bookThree(g);
			await expectCapped(book(g, { transfer: true }));
			expect(await bookingsOf(g)).toHaveLength(3);
		});

		it('still replays the ack of an earlier hold once the cap is reached', async () => {
			const f = await hotel();
			const holdId = randomUUID();
			await executePublicCommand(HoldRooms, holdRooms, { property: f.slug, holdId, checkIn: DATE, checkOut: addDays(DATE, 1), roomTypeIds: [f.types[0]!.id] }, { db, now: NOW });
			const first = await book(f, { holdId });
			await booked(f);
			await booked(f);
			const before = await written(f);
			expect(await book(f, { holdId })).toEqual({ ...first, replayed: true });
			expect({ ...(await written(f)), audits: before.audits }).toEqual(before);
		});

		it('answers UNAUTHENTICATED, writing nothing, when the account no longer exists', async () => {
			const f = await hotel();
			const gone = { ...f.account, accountId: randomUUID() };
			expect((await failure(book(f, { account: gone }))).code).toBe('UNAUTHENTICATED');
			expect(await written(f)).toEqual({ bookings: 0, reservations: 0, guests: 0, sold: [], audits: 1 }); // the hotel's settings save
		});
	});

	describe('who is counted together', () => {
		it('counts one account across different contact emails', async () => {
			const f = await hotel();
			for (const email of ['one@example.com', 'two@example.com', 'three@example.com']) await booked(f, { email });
			await expectCapped(book(f, { email: 'four@example.com' }));
		});

		it('counts one contact email, whatever its case, across accounts', async () => {
			const f = await hotel();
			const second = await addAccount(f);
			await booked(f, { email: 'shared@example.com' });
			await booked(f, { email: 'Shared@Example.com' });
			await booked(f, { account: second, email: 'SHARED@EXAMPLE.COM' });
			const before = await written(f);
			await expectCapped(book(f, { account: second, email: 'sHaReD@example.com' }));
			await expectCapped(book(f, { account: await addAccount(f), email: 'shared@example.com' }));
			expect(await written(f)).toEqual(before);
			await expect(book(f, { account: second, email: 'other@example.com' })).resolves.toMatchObject({ totalCents: NIGHT });
		});

		it("ignores another property's bookings under the same contact email", async () => {
			const f = await hotel();
			const other = await hotel();
			await bookThree(other);
			await bookThree(f);
			expect(await bookingsOf(f)).toHaveLength(3);
			await expectCapped(book(f));
		});
	});

	describe('what stops counting', () => {
		it('a cancelled booking', async () => {
			const f = await hotel();
			const [first] = await bookThree(f);
			await expectCapped(book(f));
			await executeCommand(CancelReservation, cancelReservationHandler, { reservationId: first![0]! }, { db, actor: f.admin, now: NOW });
			await expect(book(f)).resolves.toMatchObject({ totalCents: NIGHT });
			await expectCapped(book(f));
		});

		it('but not a booking with one of its rooms still confirmed', async () => {
			const f = await hotel();
			const [first] = await bookThree(f, { rooms: 2 });
			await executeCommand(CancelReservation, cancelReservationHandler, { reservationId: first![0]! }, { db, actor: f.admin, now: NOW });
			await expectCapped(book(f));
		});

		it('a stay whose check-out is today or earlier', async () => {
			const f = await hotel();
			await bookThree(f, { checkIn: TODAY });
			// The day before check-out the three still count.
			await expectCapped(book(f));
			const checkOutDay = new Date(NOW.getTime() + 86_400_000);
			await expect(book(f, { now: checkOutDay })).resolves.toMatchObject({ totalCents: NIGHT });
		});

		it('a checked-in stay', async () => {
			const f = await hotel();
			const [first] = await bookThree(f, { checkIn: TODAY });
			await executeCommand(
				CheckIn,
				checkInHandler,
				{ reservationId: first![0]!, roomUnitId: f.types[0]!.units[0]!.id, idDocumentType: 'Passport', idDocumentNumber: 'P1234567' },
				{ db, actor: f.admin, now: NOW }
			);
			await expect(book(f)).resolves.toMatchObject({ totalCents: NIGHT });
		});

		it('a transfer booking once the payment is confirmed', async () => {
			const f = await hotel();
			const paid = await booked(f, { transfer: true });
			await booked(f);
			await booked(f);
			await expectCapped(book(f));
			await executeCommand(ConfirmTransfer, confirmTransfer, { reservationId: paid[0]!, amountCents: NIGHT, referenceNo: 'TRX123456' }, { db, actor: f.admin, now: NOW });
			await expect(book(f)).resolves.toMatchObject({ totalCents: NIGHT });
			await expectCapped(book(f));
		});
	});

	describe('races', () => {
		it('lets exactly three of six parallel bookings by one account through', async () => {
			const f = await hotel();
			const accepted = await race(Array.from({ length: 6 }, (_, i) => book(f, { email: `p${i}@example.com` })));
			expect(accepted).toBe(3);
			expect(await written(f)).toMatchObject({ bookings: 3, reservations: 3, guests: 3, sold: [[DATE, 3]], audits: 4 });
		});

		it('lets exactly three of six accounts sharing a contact email through', async () => {
			const f = await hotel();
			const accounts = await Promise.all(Array.from({ length: 6 }, () => addAccount(f)));
			const accepted = await race(accounts.map((account, i) => book(f, { account, email: i % 2 ? 'Shared@Example.com' : 'shared@example.com' })));
			expect(accepted).toBe(3);
			expect(await written(f)).toMatchObject({ bookings: 3, reservations: 3, guests: 3, sold: [[DATE, 3]], audits: 4 });
		});
	});
});
