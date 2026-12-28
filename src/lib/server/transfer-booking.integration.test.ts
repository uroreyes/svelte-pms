/** Online GCash / bank transfer: PENDING holds inventory until front desk confirms or rejects. Real Postgres. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DB } from './db/client';
import {
	auditEvent,
	booking,
	folio,
	folioItem,
	folioPayment,
	guest as guestTable,
	paymentQr,
	reservation,
	rolePermission,
	roomInventoryDaily
} from './db/schema';
import { executeCommand, executePublicCommand, executePublicQuery, executeQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { addStaff, guest, makeProperty, NOW, openTestDb, TEST_DB_URL, TEST_PII_KEYRING, TODAY, type Fixture } from './testkit';
import type { Actor } from './cqrs/actor';
import { addDays } from '$lib/shared/domain/dates';
import type { TransferChannel } from '$lib/shared/domain/enums';
import { HoldRooms } from '$lib/features/booking-engine/hold-rooms/contract';
import { holdRooms } from '$lib/features/booking-engine/hold-rooms/handler.server';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { SearchAvailability } from '$lib/features/booking-engine/search-availability/contract';
import { searchAvailability } from '$lib/features/booking-engine/search-availability/handler.server';
import { GetPaymentQr } from '$lib/features/booking-engine/get-payment-qr/contract';
import { getPaymentQr } from '$lib/features/booking-engine/get-payment-qr/handler.server';
import { GetConfirmation } from '$lib/features/booking-engine/get-confirmation/contract';
import { getConfirmation } from '$lib/features/booking-engine/get-confirmation/handler.server';
import { ConfirmTransfer } from '$lib/features/reservations/confirm-transfer/contract';
import { confirmTransfer } from '$lib/features/reservations/confirm-transfer/handler.server';
import { RejectTransfer } from '$lib/features/reservations/reject-transfer/contract';
import { rejectTransfer } from '$lib/features/reservations/reject-transfer/handler.server';
import { UploadPaymentQr } from '$lib/features/setup/upload-payment-qr/contract';
import { uploadPaymentQr } from '$lib/features/setup/upload-payment-qr/handler.server';
import { DeletePaymentQr } from '$lib/features/setup/delete-payment-qr/contract';
import { deletePaymentQr } from '$lib/features/setup/delete-payment-qr/handler.server';
import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
import { updatePropertySettings } from '$lib/features/setup/update-property-settings/handler.server';
import { GetSetup } from '$lib/features/setup/get-setup/contract';
import { getSetup } from '$lib/features/setup/get-setup/handler.server';
import { GetReservation } from '$lib/features/reservations/get-reservation/contract';
import { getReservation } from '$lib/features/reservations/get-reservation/handler.server';
import { GetTapeChart } from '$lib/features/reservations/get-tape-chart/contract';
import { getTapeChart } from '$lib/features/reservations/get-tape-chart/handler.server';
import { GetDailyOps } from '$lib/features/front-desk/get-daily-ops/contract';
import { getDailyOps } from '$lib/features/front-desk/get-daily-ops/handler.server';
import { CheckIn } from '$lib/features/front-desk/check-in/contract';
import { makeCheckIn } from '$lib/features/front-desk/check-in/handler.server';
import { GetPendingPayments } from '$lib/features/front-desk/get-pending-payments/contract';
import { getPendingPayments } from '$lib/features/front-desk/get-pending-payments/handler.server';
import { MarkNoShow } from '$lib/features/reservations/mark-no-show/contract';
import { markNoShowHandler } from '$lib/features/reservations/mark-no-show/handler.server';
import { ModifyReservation } from '$lib/features/reservations/modify-reservation/contract';
import { modifyReservation } from '$lib/features/reservations/modify-reservation/handler.server';
import { AssignRoom } from '$lib/features/reservations/assign-room/contract';
import { assignRoom } from '$lib/features/reservations/assign-room/handler.server';
import { CancelReservation } from '$lib/features/reservations/cancel-reservation/contract';
import { cancelReservationHandler } from '$lib/features/reservations/cancel-reservation/handler.server';
import { RunNightAudit } from '$lib/features/folio/run-night-audit/contract';
import { runNightAudit } from '$lib/features/folio/run-night-audit/handler.server';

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
const EMAIL = 'payments@hotel.test';
const BANK = 'Acme Bank 0099-1234-5678';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 3, 4]);

const ctx = (f: Fixture, actor: Actor = f.admin, now = NOW) => ({ db, actor, now });
const failure = async (p: Promise<unknown>) => {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return e as DomainError;
};
const code = async (p: Promise<unknown>) => (await failure(p)).code;

const settings = (f: Fixture, over: Record<string, unknown> = {}) =>
	executeCommand(
		UpdatePropertySettings,
		updatePropertySettings,
		{ name: 'Hotel', address: '', currency: 'USD', timezone: 'UTC', roomPostingMode: 'NIGHTLY', ...over },
		ctx(f)
	);
const upload = (f: Fixture, channel: TransferChannel, bytes: Buffer = PNG, actor: Actor = f.admin) =>
	executeCommand(UploadPaymentQr, uploadPaymentQr, { channel, imageData: bytes.toString('base64') }, ctx(f, actor));
const removeQr = (f: Fixture, channel: TransferChannel, actor: Actor = f.admin) =>
	executeCommand(DeletePaymentQr, deletePaymentQr, { channel }, ctx(f, actor));

/** A property that offers bank transfer (text only, no QR). */
async function hotel(types: [string, number, number][] = [['Std', 10000, 2]], mode: 'UPFRONT' | 'NIGHTLY' = 'NIGHTLY') {
	const f = await makeProperty(db, types, { mode });
	await settings(f, { paymentEmail: EMAIL, bankTransferDetails: BANK, roomPostingMode: mode });
	return f;
}

interface BookOptions {
	types?: number[];
	nights?: number;
	checkIn?: string;
	expected?: number;
	over?: Record<string, unknown>;
}
function submit(f: Fixture, { types = [0], nights = 1, checkIn = DATE, expected, over = {} }: BookOptions = {}) {
	const rooms = types.map((i) => ({ roomTypeId: f.types[i]!.id, adults: 1 }));
	// Base rates of the fixtures are 10000 (Std) and 20000 (Dlx), each + 10% tax.
	const price = types.reduce((sum, i) => sum + (i === 0 ? NIGHT : 2 * NIGHT) * nights, 0);
	return executePublicCommand(
		CreateBooking,
		createBooking,
		{
			property: f.slug,
			checkIn,
			checkOut: addDays(checkIn, nights),
			rooms,
			guest,
			paymentChoice: 'BANK_TRANSFER',
			transferChannel: 'BANK',
			expectedTotalCents: expected ?? price,
			...over
		},
		{ db, now: NOW, account: f.account }
	);
}

const roomsOf = (f: Fixture) =>
	db.select().from(reservation).where(eq(reservation.propertyId, f.propertyId)).orderBy(asc(reservation.quotedTotalCents), asc(reservation.createdAt));
const bookingsOf = (f: Fixture) => db.select().from(booking).where(eq(booking.propertyId, f.propertyId)).orderBy(asc(booking.createdAt));
const foliosOf = (f: Fixture) => db.select().from(folio).where(eq(folio.propertyId, f.propertyId));
const paymentsOf = async (f: Fixture) =>
	(
		await db
			.select({ p: folioPayment })
			.from(folioPayment)
			.innerJoin(folio, eq(folio.id, folioPayment.folioId))
			.where(eq(folio.propertyId, f.propertyId))
	).map((x) => x.p);
const sold = async (f: Fixture) =>
	(
		await db
			.select()
			.from(roomInventoryDaily)
			.where(inArray(roomInventoryDaily.roomTypeId, f.types.map((t) => t.id)))
			.orderBy(asc(roomInventoryDaily.date))
	).map((r) => r.soldCount);
const auditsOf = (f: Fixture, command: string) =>
	db.select().from(auditEvent).where(and(eq(auditEvent.propertyId, f.propertyId), eq(auditEvent.command, command)));

/** Book by transfer and return the reservation rows (cheapest room first). */
async function pending(f: Fixture, options: BookOptions = {}) {
	const ack = await submit(f, options);
	const [b] = await db.select().from(booking).where(eq(booking.confirmationCode, ack.confirmationCode));
	const rooms = await db.select().from(reservation).where(eq(reservation.bookingId, b!.id)).orderBy(asc(reservation.quotedTotalCents), asc(reservation.createdAt));
	return { ack, booking: b!, rooms, id: rooms[0]!.id };
}

const confirm = (f: Fixture, reservationId: string, over: Record<string, unknown> = {}, actor: Actor = f.admin, idempotencyKey?: string) =>
	executeCommand(
		ConfirmTransfer,
		confirmTransfer,
		{ reservationId, amountCents: NIGHT, referenceNo: 'TRX123456', ...over },
		{ ...ctx(f, actor), idempotencyKey }
	);
const reject = (f: Fixture, reservationId: string, actor: Actor = f.admin) =>
	executeCommand(RejectTransfer, rejectTransfer, { reservationId }, ctx(f, actor));

const pendingPayments = (f: Fixture, actor: Actor = f.admin) => executeQuery(GetPendingPayments, getPendingPayments, {}, ctx(f, actor));
const search = (f: Fixture) =>
	executePublicQuery(SearchAvailability, searchAvailability, { property: f.slug, checkIn: DATE, checkOut: addDays(DATE, 2) }, { db, now: NOW });
const confirmation = (f: Fixture, bookingCode: string) =>
	executePublicQuery(GetConfirmation, getConfirmation, { property: f.slug, code: bookingCode, lastName: 'cruz' }, { db, now: NOW });
const publicQr = (property: string, id: string) => executePublicQuery(GetPaymentQr, getPaymentQr, { property, id }, { db, now: NOW });

describe.skipIf(!TEST_DB_URL)('transfer booking (integration)', () => {
	describe('placing the booking', () => {
		it('creates PENDING rooms that consume inventory, with a first-night deposit and nothing on the ledger', async () => {
			const f = await hotel();
			const { rooms, booking: b, ack } = await pending(f, { nights: 2 });
			expect(ack.totalCents).toBe(2 * NIGHT);
			expect(rooms.map((r) => [r.status, r.quotedTotalCents])).toEqual([['PENDING', 2 * NIGHT]]);
			expect(b).toMatchObject({ paymentChoice: 'BANK_TRANSFER', transferChannel: 'BANK', depositDueCents: NIGHT, transferReference: null });
			expect(await sold(f)).toEqual([1, 1]);
			expect(await foliosOf(f)).toEqual([]);
			expect(await paymentsOf(f)).toEqual([]);
			expect(await auditsOf(f, 'bookingEngine.book')).toHaveLength(1);
		});

		it('sums the deposit of each room: first night with taxes per room', async () => {
			const f = await hotel([['Std', 10000, 2], ['Dlx', 20000, 2]]);
			const { booking: b } = await pending(f, { types: [0, 1], nights: 2 });
			expect(b.depositDueCents).toBe(NIGHT + 2 * NIGHT);
		});

		it('keeps pay-at-hotel bookings CONFIRMED and stores no channel or deposit', async () => {
			const f = await hotel();
			await submit(f, { over: { paymentChoice: 'PAY_AT_HOTEL', transferChannel: 'BANK' } });
			expect((await roomsOf(f)).map((r) => r.status)).toEqual(['CONFIRMED']);
			expect((await bookingsOf(f))[0]).toMatchObject({ paymentChoice: 'PAY_AT_HOTEL', transferChannel: null, depositDueCents: null });
		});

		it('rejects transfer without a payment email, without a channel, or with a channel not offered, writing nothing', async () => {
			const noEmail = await makeProperty(db, [['Std', 10000, 2]]);
			await settings(noEmail, { bankTransferDetails: BANK });
			const offered = await hotel(); // BANK only: GCash needs a QR
			const attempts: [string, Fixture, Record<string, unknown>][] = [
				['no payment email', noEmail, {}],
				['no channel', offered, { transferChannel: undefined }],
				['channel not offered', offered, { transferChannel: 'GCASH' }],
				['unknown channel', offered, { transferChannel: 'PAYPAL' }]
			];
			for (const [label, f, over] of attempts) expect(await code(submit(f, { over })), label).toBe('VALIDATION');
			for (const f of [noEmail, offered]) {
				expect(await bookingsOf(f)).toEqual([]);
				expect(await roomsOf(f)).toEqual([]);
				expect(await sold(f)).toEqual([]);
				expect(await db.select().from(guestTable).where(eq(guestTable.propertyId, f.propertyId))).toEqual([]);
				expect(await auditsOf(f, 'bookingEngine.book')).toEqual([]);
			}
		});

		it('accepts GCash once a GCash QR is uploaded', async () => {
			const f = await hotel();
			await upload(f, 'GCASH');
			const { booking: b } = await pending(f, { over: { transferChannel: 'GCASH' } });
			expect(b.transferChannel).toBe('GCASH');
		});

		it('a PENDING room sells out the date for the next guest', async () => {
			const f = await hotel([['Std', 10000, 1]]);
			await submit(f);
			const e = await failure(submit(f, { over: { guest: { firstName: 'Ben', lastName: 'Lim', email: 'ben@example.com' } } }));
			expect(e.code).toBe('CONFLICT');
			expect(e.details).toMatchObject({ reason: 'SOLD_OUT', date: DATE });
			expect(await sold(f)).toEqual([1]);
			expect(await bookingsOf(f)).toHaveLength(1);
		});
	});

	describe('cap on unpaid bookings', () => {
		const roomy = () => hotel([['Std', 10000, 5]]);
		const written = async (f: Fixture) => [
			(await bookingsOf(f)).length,
			(await roomsOf(f)).length,
			(await db.select().from(guestTable).where(eq(guestTable.propertyId, f.propertyId))).length,
			await sold(f),
			(await auditsOf(f, 'bookingEngine.book')).length
		];

		it.each([
			['confirmed', confirm],
			['rejected', reject]
		] as const)('refuses a third booking, writing nothing, until an earlier one is %s', async (_, settle) => {
			const f = await roomy();
			const first = await pending(f, { types: [0, 0] });
			await pending(f);
			const before = await written(f);
			const e = await failure(submit(f));
			expect(e.code).toBe('CONFLICT');
			expect(e.message).toMatch(/awaiting payment/);
			expect(await written(f)).toEqual(before);
			await settle(f, first.id);
			await expect(submit(f)).resolves.toMatchObject({ totalCents: NIGHT });
		});

		it('lets only two of several concurrent submits through', async () => {
			const f = await roomy();
			const results = await Promise.allSettled([1, 2, 3, 4].map(() => submit(f)));
			expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
			expect(await bookingsOf(f)).toHaveLength(2);
		});

		it('still replays the ack of an earlier submit once the cap is reached', async () => {
			const f = await roomy();
			const holdId = randomUUID();
			await executePublicCommand(HoldRooms, holdRooms, { property: f.slug, holdId, checkIn: DATE, checkOut: addDays(DATE, 1), roomTypeIds: [f.types[0]!.id] }, { db, now: NOW });
			const first = await submit(f, { over: { holdId } });
			await pending(f);
			expect(await submit(f, { over: { holdId } })).toEqual({ ...first, replayed: true });
		});

		it('does not limit pay-at-hotel bookings', async () => {
			const f = await roomy();
			await pending(f);
			await pending(f);
			await expect(submit(f, { over: { paymentChoice: 'PAY_AT_HOTEL' } })).resolves.toMatchObject({ totalCents: NIGHT });
		});
	});

	describe('confirming the payment', () => {
		it('confirms the room, records one TRANSFER payment with the normalized code and audits it cut to 4', async () => {
			const f = await hotel();
			const p = await pending(f, { nights: 2 });
			const ack = await confirm(f, p.id, { referenceNo: '  trx 9988-7766 ' });
			expect(ack).toEqual({ reservationId: p.id, confirmedRooms: 1 });
			expect((await roomsOf(f))[0]!.status).toBe('CONFIRMED');
			const folios = await foliosOf(f);
			expect(folios).toHaveLength(1);
			expect(folios[0]).toMatchObject({ isPrimary: true, receivesRoomCharges: true, totalChargesCents: 0, totalPaymentsCents: NIGHT, balanceCents: -NIGHT });
			expect(await paymentsOf(f)).toMatchObject([
				{ method: 'TRANSFER', kind: 'PAYMENT', amountCents: NIGHT, referenceNo: 'TRX99887766', staffUserId: f.admin.userId }
			]);
			expect((await bookingsOf(f))[0]!.transferReference).toBe('TRX99887766');
			expect(await sold(f)).toEqual([1, 1]);
			const audits = await auditsOf(f, 'reservations.confirmTransfer');
			expect(audits).toHaveLength(1);
			expect(audits[0]).toMatchObject({ reservationId: p.id, actorUserId: f.admin.userId });
			expect(audits[0]!.input).toMatchObject({ referenceNo: '…7766', amountCents: NIGHT });
			expect(JSON.stringify(audits[0]!.input)).not.toContain('TRX9988');
		});

		it('writes an append-only payment row', async () => {
			const f = await hotel();
			const p = await pending(f);
			await confirm(f, p.id);
			const [row] = await paymentsOf(f);
			await expect(db.update(folioPayment).set({ amountCents: 1 }).where(eq(folioPayment.id, row!.id))).rejects.toThrow();
			await expect(db.delete(folioPayment).where(eq(folioPayment.id, row!.id))).rejects.toThrow();
		});

		it('rejects a bad amount or transaction code with VALIDATION', async () => {
			const f = await hotel();
			const p = await pending(f);
			for (const over of [{ amountCents: 0 }, { amountCents: -1 }, { amountCents: 1.5 }, { referenceNo: 'ab' }, { referenceNo: '    ' }, { referenceNo: 'bad#code' }, { referenceNo: 'A'.repeat(41) }]) {
				expect(await code(confirm(f, p.id, over)), JSON.stringify(over)).toBe('VALIDATION');
			}
			expect((await roomsOf(f))[0]!.status).toBe('PENDING');
			expect(await foliosOf(f)).toEqual([]);
		});

		it('splits a two-room payment in proportion, one payment on each room folio', async () => {
			const f = await hotel([['Std', 10000, 2]]);
			const p = await pending(f, { types: [0, 0] });
			expect(await confirm(f, p.id, { amountCents: 2 * NIGHT })).toEqual({ reservationId: p.id, confirmedRooms: 2 });
			const folios = await foliosOf(f);
			expect(folios.map((x) => x.balanceCents)).toEqual([-NIGHT, -NIGHT]);
			expect(new Set(folios.map((x) => x.reservationId))).toEqual(new Set(p.rooms.map((r) => r.id)));
			expect((await paymentsOf(f)).map((x) => [x.amountCents, x.referenceNo])).toEqual([[NIGHT, 'TRX123456'], [NIGHT, 'TRX123456']]);
			expect((await roomsOf(f)).map((r) => r.status)).toEqual(['CONFIRMED', 'CONFIRMED']);
			expect(await auditsOf(f, 'reservations.confirmTransfer')).toHaveLength(1);
		});

		it('weights the split by each room total and accepts an amount below the deposit', async () => {
			const f = await hotel([['Std', 10000, 1], ['Dlx', 20000, 1]]);
			const p = await pending(f, { types: [0, 1] });
			await confirm(f, p.id, { amountCents: 16500 });
			const folios = await foliosOf(f);
			const balanceOf = (reservationId: string) => folios.find((x) => x.reservationId === reservationId)!.balanceCents;
			expect(p.rooms.map((r) => balanceOf(r.id))).toEqual([-5500, -11000]);
		});

		it('skips the payment row of a room whose share is zero but still confirms it', async () => {
			const f = await hotel();
			const p = await pending(f, { types: [0, 0] });
			await confirm(f, p.id, { amountCents: 1 });
			expect((await paymentsOf(f)).map((x) => x.amountCents)).toEqual([1]);
			expect((await roomsOf(f)).map((r) => r.status)).toEqual(['CONFIRMED', 'CONFIRMED']);
			expect(await foliosOf(f)).toHaveLength(2);
		});

		it('refuses one cent over the booking total and writes nothing', async () => {
			const f = await hotel([['Std', 10000, 1], ['Dlx', 20000, 1]]);
			const p = await pending(f, { types: [0, 1] });
			expect(await code(confirm(f, p.id, { amountCents: 3 * NIGHT + 1 }))).toBe('CONFLICT');
			expect((await roomsOf(f)).map((r) => r.status)).toEqual(['PENDING', 'PENDING']);
			expect((await bookingsOf(f))[0]!.transferReference).toBeNull();
			expect(await foliosOf(f)).toEqual([]);
			expect(await paymentsOf(f)).toEqual([]);
			expect(await auditsOf(f, 'reservations.confirmTransfer')).toEqual([]);
		});

		it('refuses a code already recorded on another booking and names it; the same code works at another property', async () => {
			const f = await hotel();
			const a = await pending(f);
			const b = await pending(f);
			await confirm(f, a.id, { referenceNo: 'SAME-0001' });
			const e = await failure(confirm(f, b.id, { referenceNo: 'same-0001' }));
			expect(e.code).toBe('CONFLICT');
			expect(e.message).toBe(`That transaction code is already recorded on booking ${a.booking.confirmationCode}`);
			// A hyphenated or spaced retype of a used code is still the same code.
			expect(await code(confirm(f, b.id, { referenceNo: 'SA-ME 00/01' }))).toBe('CONFLICT');
			expect(await paymentsOf(f)).toHaveLength(1);
			const other = await hotel();
			const c = await pending(other);
			await expect(confirm(other, c.id, { referenceNo: 'SAME-0001' })).resolves.toMatchObject({ confirmedRooms: 1 });
		});

		it('replays the first ack for a retried idempotency key without a second payment', async () => {
			const f = await hotel();
			const p = await pending(f);
			const key = randomUUID();
			const first = await confirm(f, p.id, {}, f.admin, key);
			expect(await confirm(f, p.id, {}, f.admin, key)).toEqual({ ...first, replayed: true });
			expect(await paymentsOf(f)).toHaveLength(1);
			expect(await auditsOf(f, 'reservations.confirmTransfer')).toHaveLength(1);
		});

		it('check-in after confirm reuses the folio; balance is charges minus the deposit', async () => {
			const f = await hotel();
			const p = await pending(f, { nights: 2, checkIn: TODAY });
			await confirm(f, p.id, { amountCents: 5000 });
			const [early] = await foliosOf(f);
			// Arrives a day late: the elapsed night is posted at check-in.
			const later = new Date(NOW.getTime() + 86_400_000);
			const ack = await executeCommand(
				CheckIn,
				checkInHandler,
				{ reservationId: p.id, roomUnitId: f.types[0]!.units[0]!.id, idDocumentType: 'Passport', idDocumentNumber: 'P1234567' },
				ctx(f, f.admin, later)
			);
			expect(ack).toEqual({ reservationId: p.id, folioId: early!.id, postedNights: 1 });
			const folios = await foliosOf(f);
			expect(folios).toHaveLength(1);
			expect(folios[0]).toMatchObject({ isPrimary: true, totalChargesCents: NIGHT, totalPaymentsCents: 5000, balanceCents: NIGHT - 5000 });
			const items = await db.select().from(folioItem).where(eq(folioItem.folioId, early!.id));
			expect(items.reduce((s, i) => s + i.totalCents, 0)).toBe(NIGHT);
		});
	});

	describe('races', () => {
		it('lets exactly one of several concurrent confirms through, with one payment', async () => {
			const f = await hotel();
			const p = await pending(f);
			const results = await Promise.allSettled([1, 2, 3, 4].map((n) => confirm(f, p.id, { referenceNo: `RACE-000${n}` })));
			expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
			for (const r of results) if (r.status === 'rejected') expect((r.reason as DomainError).code).toBe('CONFLICT');
			expect(await paymentsOf(f)).toHaveLength(1);
			expect(await foliosOf(f)).toHaveLength(1);
			expect(await auditsOf(f, 'reservations.confirmTransfer')).toHaveLength(1);
		});

		it('records one code on only one of two bookings confirmed at the same time', async () => {
			for (let round = 0; round < 3; round++) {
				const f = await hotel();
				const a = await pending(f);
				const b = await pending(f);
				const results = await Promise.allSettled([a, b].map((x) => confirm(f, x.id, { referenceNo: 'DUPE-7777' })));
				expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
				const loserIndex = results.findIndex((r) => r.status === 'rejected');
				const lost = results[loserIndex] as PromiseRejectedResult;
				expect(lost.reason).toBeInstanceOf(DomainError);
				expect((lost.reason as DomainError).code).toBe('CONFLICT');
				const loser = [a, b][loserIndex]!;
				const [row] = await db.select().from(reservation).where(eq(reservation.id, loser.id));
				expect(row!.status).toBe('PENDING');
				expect(await db.select().from(folio).where(eq(folio.reservationId, loser.id))).toEqual([]);
				expect(await paymentsOf(f)).toHaveLength(1);
				expect((await bookingsOf(f)).map((x) => x.transferReference).filter(Boolean)).toEqual(['DUPE7777']);
			}
		});

		it('lets only one of a concurrent confirm and reject win, leaving a consistent state', async () => {
			const f = await hotel();
			const p = await pending(f);
			const [c, r] = await Promise.allSettled([confirm(f, p.id), reject(f, p.id)]);
			expect([c.status, r.status].sort()).toEqual(['fulfilled', 'rejected']);
			const confirmed = c.status === 'fulfilled';
			expect((await roomsOf(f))[0]!.status).toBe(confirmed ? 'CONFIRMED' : 'CANCELLED');
			expect(await sold(f)).toEqual([confirmed ? 1 : 0]);
			expect(await paymentsOf(f)).toHaveLength(confirmed ? 1 : 0);
		});
	});

	describe('rejecting the booking', () => {
		it('cancels every room of the booking, frees inventory and records no money', async () => {
			const f = await hotel([['Std', 10000, 1], ['Dlx', 20000, 1]]);
			const p = await pending(f, { types: [0, 1] });
			expect(await sold(f)).toEqual([1, 1]);
			expect(await reject(f, p.rooms[1]!.id)).toEqual({ reservationId: p.rooms[1]!.id, cancelledRooms: 2 });
			const rooms = await roomsOf(f);
			expect(rooms.map((r) => [r.status, r.cancelledAt?.toISOString()])).toEqual([
				['CANCELLED', NOW.toISOString()],
				['CANCELLED', NOW.toISOString()]
			]);
			expect(await sold(f)).toEqual([0, 0]);
			expect(await foliosOf(f)).toEqual([]);
			const audits = await auditsOf(f, 'reservations.rejectTransfer');
			expect(audits).toHaveLength(1);
			expect(audits[0]!.reservationId).toBe(p.rooms[1]!.id);
		});

		it('leaves nothing to confirm or reject afterwards', async () => {
			const f = await hotel();
			const p = await pending(f);
			await reject(f, p.id);
			expect(await code(confirm(f, p.id))).toBe('CONFLICT');
			expect(await code(reject(f, p.id))).toBe('CONFLICT');
			expect(await paymentsOf(f)).toEqual([]);
			expect(await sold(f)).toEqual([0]);
		});

		it('cannot reject or re-confirm a confirmed booking', async () => {
			const f = await hotel();
			const p = await pending(f);
			await confirm(f, p.id);
			expect(await code(reject(f, p.id))).toBe('CONFLICT');
			expect(await code(confirm(f, p.id, { referenceNo: 'OTHER-1' }))).toBe('CONFLICT');
			expect((await roomsOf(f))[0]!.status).toBe('CONFIRMED');
			expect(await sold(f)).toEqual([1]);
		});
	});

	describe('a PENDING room is not yet a confirmed one', () => {
		it('refuses check-in, no-show, modify, room assignment and cancel', async () => {
			const f = await hotel();
			const p = await pending(f, { checkIn: TODAY, nights: 2 });
			const unit = f.types[0]!.units[0]!.id;
			const commands: [string, () => Promise<unknown>][] = [
				['check-in', () => executeCommand(CheckIn, checkInHandler, { reservationId: p.id, roomUnitId: unit, idDocumentType: 'Passport', idDocumentNumber: 'P1234567' }, ctx(f))],
				['no-show', () => executeCommand(MarkNoShow, markNoShowHandler, { reservationId: p.id }, ctx(f))],
				['modify', () => executeCommand(ModifyReservation, modifyReservation, { reservationId: p.id, checkOut: addDays(TODAY, 3) }, ctx(f))],
				['assign room', () => executeCommand(AssignRoom, assignRoom, { reservationId: p.id, roomUnitId: unit }, ctx(f))],
				['cancel', () => executeCommand(CancelReservation, cancelReservationHandler, { reservationId: p.id }, ctx(f))]
			];
			for (const [label, run] of commands) expect(await code(run()), label).toBe('CONFLICT');
			expect((await roomsOf(f))[0]).toMatchObject({ status: 'PENDING', roomUnitId: null, checkOut: addDays(TODAY, 2) });
			expect(await sold(f)).toEqual([1, 1]);
			expect(await foliosOf(f)).toEqual([]);
		});

		it('night audit neither no-shows nor bills a PENDING stay whose arrival has passed', async () => {
			const f = await hotel();
			const p = await pending(f, { checkIn: TODAY, nights: 2 });
			const ack = await executeCommand(RunNightAudit, runNightAudit, { businessDate: addDays(TODAY, 1) }, ctx(f));
			expect(ack).toMatchObject({ posted: 0, noShows: 0 });
			const [row] = await db.select().from(reservation).where(eq(reservation.id, p.id));
			expect(row!.status).toBe('PENDING');
			expect(await sold(f)).toEqual([1, 1]);
		});
	});

	describe('roles and tenants', () => {
		it('lets front desk confirm and reject', async () => {
			const f = await hotel();
			const desk = await addStaff(db, f, { role: 'FRONT_DESK' });
			const a = await pending(f);
			const b = await pending(f);
			await expect(confirm(f, a.id, {}, desk)).resolves.toMatchObject({ confirmedRooms: 1 });
			await expect(reject(f, b.id, desk)).resolves.toMatchObject({ cancelledRooms: 1 });
			expect((await paymentsOf(f))[0]!.staffUserId).toBe(desk.userId);
		});

		it.each(['POS', 'REVENUE_MANAGER'] as const)('forbids %s from confirming, rejecting and managing QR codes', async (role) => {
			const f = await hotel();
			const actor = await addStaff(db, f, { role });
			const p = await pending(f);
			expect(await code(confirm(f, p.id, {}, actor))).toBe('FORBIDDEN');
			expect(await code(reject(f, p.id, actor))).toBe('FORBIDDEN');
			expect(await code(upload(f, 'GCASH', PNG, actor))).toBe('FORBIDDEN');
			expect(await code(removeQr(f, 'GCASH', actor))).toBe('FORBIDDEN');
			expect((await roomsOf(f))[0]!.status).toBe('PENDING');
		});

		it.each(['folio.manage', 'reservations.manage'])('forbids confirming without %s', async (permission) => {
			const f = await hotel();
			const desk = await addStaff(db, f, { role: 'FRONT_DESK' });
			await db.insert(rolePermission).values({ propertyId: f.propertyId, role: 'FRONT_DESK', permission, granted: false });
			const p = await pending(f);
			expect(await code(confirm(f, p.id, {}, desk))).toBe('FORBIDDEN');
			expect((await roomsOf(f))[0]!.status).toBe('PENDING');
			expect(await paymentsOf(f)).toEqual([]);
			expect((await bookingsOf(f))[0]!.transferReference).toBeNull();
		});

		it("answers NOT_FOUND to another property's admin", async () => {
			const f = await hotel();
			const other = await hotel();
			const p = await pending(f);
			expect(await code(confirm(other, p.id))).toBe('NOT_FOUND');
			expect(await code(reject(other, p.id))).toBe('NOT_FOUND');
			expect((await roomsOf(f))[0]!.status).toBe('PENDING');
			expect(await sold(f)).toEqual([1]);
			expect(await paymentsOf(f)).toEqual([]);
		});

		it('serves a payment QR only under its own property slug', async () => {
			const f = await hotel();
			const other = await hotel();
			const { paymentQrId } = await upload(f, 'GCASH');
			const served = await publicQr(f.slug, paymentQrId);
			expect(served.contentType).toBe('image/png');
			expect(Buffer.from(served.bytes)).toEqual(PNG);
			expect(await code(publicQr(other.slug, paymentQrId))).toBe('NOT_FOUND');
			expect(await code(removeQr(other, 'GCASH'))).toBe('NOT_FOUND');
			await expect(publicQr(f.slug, paymentQrId)).resolves.toMatchObject({ contentType: 'image/png' });
		});
	});

	describe('transfer settings', () => {
		it("keeps the payment email when omitted, clears it on '' and hides transfer, and validates the address", async () => {
			const f = await hotel();
			const stored = async () => (await executeQuery(GetSetup, getSetup, {}, ctx(f))).property.paymentEmail;
			await settings(f);
			expect(await stored()).toBe(EMAIL);
			expect((await search(f)).property.transfer).toEqual({ email: EMAIL, options: [{ channel: 'BANK', qrId: null, details: BANK }] });
			expect(await code(settings(f, { paymentEmail: 'not-an-address' }))).toBe('VALIDATION');
			expect(await stored()).toBe(EMAIL);
			await settings(f, { paymentEmail: '' });
			expect(await stored()).toBe('');
			expect((await search(f)).property.transfer).toBeNull();
		});

		it('replacing a QR keeps one row under a new id; the old URL stops working', async () => {
			const f = await hotel();
			const first = await upload(f, 'GCASH', PNG);
			const second = await upload(f, 'GCASH', JPEG);
			expect(second.paymentQrId).not.toBe(first.paymentQrId);
			const rows = await db.select().from(paymentQr).where(eq(paymentQr.propertyId, f.propertyId));
			expect(rows.map((r) => [r.id, r.channel, r.contentType])).toEqual([[second.paymentQrId, 'GCASH', 'image/jpeg']]);
			expect(await code(publicQr(f.slug, first.paymentQrId))).toBe('NOT_FOUND');
			expect((await executeQuery(GetSetup, getSetup, {}, ctx(f))).property.paymentQrs).toEqual({ GCASH: second.paymentQrId, BANK: null });
		});

		it('keeps one row per channel when two uploads race', async () => {
			const f = await hotel();
			const results = await Promise.allSettled([upload(f, 'GCASH', PNG), upload(f, 'GCASH', JPEG)]);
			expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
			expect(await db.select().from(paymentQr).where(eq(paymentQr.propertyId, f.propertyId))).toHaveLength(1);
		});

		it('rejects a non-image and keeps the previous QR', async () => {
			const f = await hotel();
			const { paymentQrId } = await upload(f, 'BANK');
			expect(await code(upload(f, 'BANK', Buffer.from('<svg></svg>')))).toBe('VALIDATION');
			const rows = await db.select().from(paymentQr).where(eq(paymentQr.propertyId, f.propertyId));
			expect(rows.map((r) => r.id)).toEqual([paymentQrId]);
		});

		it('removing a QR removes the option from search', async () => {
			const f = await hotel();
			const { paymentQrId } = await upload(f, 'GCASH');
			expect((await search(f)).property.transfer?.options).toEqual([
				{ channel: 'GCASH', qrId: paymentQrId, details: null },
				{ channel: 'BANK', qrId: null, details: BANK }
			]);
			expect(await removeQr(f, 'GCASH')).toEqual({ channel: 'GCASH' });
			expect((await search(f)).property.transfer?.options.map((o) => o.channel)).toEqual(['BANK']);
			expect(await code(removeQr(f, 'GCASH'))).toBe('NOT_FOUND');
		});

		it('audits upload and removal without the image bytes', async () => {
			const f = await hotel();
			await upload(f, 'GCASH');
			await removeQr(f, 'GCASH');
			const uploads = await auditsOf(f, 'setup.uploadPaymentQr');
			expect(uploads).toHaveLength(1);
			expect(uploads[0]!.input).toEqual({ channel: 'GCASH', imageData: '[redacted]' });
			expect(await auditsOf(f, 'setup.deletePaymentQr')).toHaveLength(1);
		});
	});

	describe('read models', () => {
		it('daily ops lists one awaiting-payment row per booking, oldest first, outside the other lists', async () => {
			const f = await hotel([['Std', 10000, 3]]);
			const first = await pending(f, { types: [0, 0], checkIn: TODAY });
			const second = await pending(f);
			const view = await executeQuery(GetDailyOps, getDailyOps, {}, ctx(f));
			expect(view.timezone).toBe('UTC');
			expect(view.awaitingPayment.map((r) => ({ ...r, reservationId: undefined }))).toEqual(
				[
					{ booking: first.booking, checkIn: TODAY, rooms: 2, depositDueCents: 2 * NIGHT },
					{ booking: second.booking, checkIn: DATE, rooms: 1, depositDueCents: NIGHT }
				].map((x) => ({
					reservationId: undefined,
					bookingCode: x.booking.confirmationCode,
					guestName: 'Cruz, Ana',
					checkIn: x.checkIn,
					bookedAt: x.booking.createdAt.toISOString(),
					channel: 'BANK',
					depositDueCents: x.depositDueCents,
					rooms: x.rooms
				}))
			);
			expect(first.rooms.map((r) => r.id)).toContain(view.awaitingPayment[0]!.reservationId);
			expect([view.arrivals, view.departures, view.inHouse, view.pendingNoShows]).toEqual([[], [], [], []]);
			await confirm(f, first.id);
			const after = await executeQuery(GetDailyOps, getDailyOps, {}, ctx(f));
			expect(after.awaitingPayment.map((r) => r.bookingCode)).toEqual([second.booking.confirmationCode]);
			expect(after.arrivals).toHaveLength(2);
		});

		it('pending payments counts a two-room booking once and drops it once confirmed', async () => {
			const f = await hotel();
			expect(await pendingPayments(f)).toEqual({ count: 0, latestBookedAt: null });
			const p = await pending(f, { types: [0, 0] });
			expect(p.rooms).toHaveLength(2);
			expect(await pendingPayments(f)).toEqual({ count: 1, latestBookedAt: p.booking.createdAt.toISOString() });
			await confirm(f, p.id);
			expect(await pendingPayments(f)).toEqual({ count: 0, latestBookedAt: null });
		});

		it('pending payments reports the newest booking time and drops rejected bookings', async () => {
			const f = await hotel();
			const first = await pending(f);
			const second = await pending(f);
			expect(await pendingPayments(f)).toEqual({ count: 2, latestBookedAt: second.booking.createdAt.toISOString() });
			await reject(f, second.id);
			expect(await pendingPayments(f)).toEqual({ count: 1, latestBookedAt: first.booking.createdAt.toISOString() });
			await reject(f, first.id);
			expect(await pendingPayments(f)).toEqual({ count: 0, latestBookedAt: null });
		});

		it('pending payments ignores pay-at-hotel bookings and other properties', async () => {
			const f = await hotel();
			const other = await hotel();
			await submit(f, { over: { paymentChoice: 'PAY_AT_HOTEL' } });
			expect(await pendingPayments(f)).toEqual({ count: 0, latestBookedAt: null });
			await pending(f);
			expect(await pendingPayments(other)).toEqual({ count: 0, latestBookedAt: null });
			expect((await pendingPayments(f)).count).toBe(1);
		});

		it('pending payments is open to front desk and forbidden to POS', async () => {
			const f = await hotel();
			await pending(f);
			const desk = await addStaff(db, f, { role: 'FRONT_DESK' });
			const pos = await addStaff(db, f, { role: 'POS' });
			expect((await pendingPayments(f, desk)).count).toBe(1);
			expect(await code(pendingPayments(f, pos))).toBe('FORBIDDEN');
		});

		it('tape chart shows a PENDING stay in the unallocated lane', async () => {
			const f = await hotel();
			const p = await pending(f);
			const view = await executeQuery(GetTapeChart, getTapeChart, { start: DATE, days: '7' }, ctx(f));
			expect(view.groups[0]!.unallocated.flat().map((b) => [b.id, b.status])).toEqual([[p.id, 'PENDING']]);
		});

		it('reservation detail reports the booking transfer fields', async () => {
			const f = await hotel();
			const p = await pending(f, { types: [0, 0] });
			const detail = async () => (await executeQuery(GetReservation, getReservation, { reservationId: p.id }, ctx(f))).reservation;
			expect((await detail()).webBooking).toMatchObject({
				transferChannel: 'BANK',
				depositDueCents: 2 * NIGHT,
				transferReference: null,
				pendingTotalCents: 2 * NIGHT,
				pendingRooms: 2
			});
			await confirm(f, p.id);
			expect((await detail()).webBooking).toMatchObject({ transferReference: 'TRX123456', pendingTotalCents: 0, pendingRooms: 0 });
		});

		it('guest confirmation shows how to pay until the booking is confirmed, by booking or room code', async () => {
			const f = await hotel();
			const p = await pending(f, { types: [0, 0] });
			const payment = {
				bookingCode: p.booking.confirmationCode,
				channel: 'BANK',
				email: EMAIL,
				qrId: null,
				details: BANK,
				depositDueCents: 2 * NIGHT
			};
			expect((await confirmation(f, p.booking.confirmationCode)).payment).toEqual(payment);
			expect((await confirmation(f, p.rooms[0]!.confirmationCode)).payment).toEqual(payment);
			await confirm(f, p.id);
			const after = await confirmation(f, p.booking.confirmationCode);
			expect(after.payment).toBeNull();
			expect(after.rooms.map((r) => r.status)).toEqual(['CONFIRMED', 'CONFIRMED']);
		});

		it('guest confirmation has no payment block for pay-at-hotel', async () => {
			const f = await hotel();
			const ack = await submit(f, { over: { paymentChoice: 'PAY_AT_HOTEL' } });
			expect((await confirmation(f, ack.confirmationCode)).payment).toBeNull();
		});
	});
});
