/** Multi-page booking flow: billing + payment choice, bank details, billing prefill, per-type calendar. Real Postgres. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import type { DB } from './db/client';
import { auditEvent, booking, folio, folioPayment, guest as guestTable, property, reservation, roomInventoryDaily } from './db/schema';
import { executeCommand, executePublicCommand, executePublicQuery, executeQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { guest, makeProperty, NOW, openTestDb, TEST_DB_URL, TEST_PII_KEYRING, TODAY, type Fixture } from './testkit';
import { addDays } from '$lib/shared/domain/dates';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { SearchAvailability } from '$lib/features/booking-engine/search-availability/contract';
import { searchAvailability } from '$lib/features/booking-engine/search-availability/handler.server';
import { GetBookingCalendar } from '$lib/features/booking-engine/get-calendar/contract';
import { getBookingCalendar } from '$lib/features/booking-engine/get-calendar/handler.server';
import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
import { updatePropertySettings } from '$lib/features/setup/update-property-settings/handler.server';
import { GetSetup } from '$lib/features/setup/get-setup/contract';
import { getSetup } from '$lib/features/setup/get-setup/handler.server';
import { CreateReservation } from '$lib/features/reservations/create-reservation/contract';
import { createFrontDeskReservation } from '$lib/features/reservations/create-reservation/handler.server';
import { GetReservation } from '$lib/features/reservations/get-reservation/contract';
import { getReservation } from '$lib/features/reservations/get-reservation/handler.server';
import { CheckIn } from '$lib/features/front-desk/check-in/contract';
import { makeCheckIn } from '$lib/features/front-desk/check-in/handler.server';
import { ConfirmTransfer } from '$lib/features/reservations/confirm-transfer/contract';
import { confirmTransfer } from '$lib/features/reservations/confirm-transfer/handler.server';
import { UpdateFolioBilling } from '$lib/features/folio/update-folio-billing/contract';
import { updateFolioBilling } from '$lib/features/folio/update-folio-billing/handler.server';

const checkIn = makeCheckIn(() => TEST_PII_KEYRING);

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const DATE = '2030-03-10';
const NEXT = '2030-03-11';
const BANK = 'Acme Bank 0099-1234-5678';
const PAY_EMAIL = 'payments@hotel.test';
/** A guest's choice of the bank option (vs GCash). */
const byBank = { paymentChoice: 'BANK_TRANSFER', transferChannel: 'BANK' } as const;
const noTransfer = { transferChannel: null, depositDueCents: null, transferReference: null, pendingTotalCents: 0, pendingRooms: 0 };
/** One night, 100.00 + 10% tax. */
const NIGHT = 11000;
const billing = { billingName: 'Zed Payer', billingCompany: 'Globex Holdings', billingAddress: '1 Quay Street, Cebu', billingTaxId: 'TIN-555-777' };
const noBilling = { billingName: null, billingCompany: null, billingAddress: null, billingTaxId: null };

const ctx = (f: Fixture) => ({ db, actor: f.admin, now: NOW });
const failure = async (p: Promise<unknown>) => {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return e as DomainError;
};
const code = async (p: Promise<unknown>) => (await failure(p)).code;

const std = (units = 2) => makeProperty(db, [['Std', 10000, units]]);
const book = (f: Fixture, over: Record<string, unknown> = {}, rooms = 1) =>
	executePublicCommand(
		CreateBooking,
		createBooking,
		{ property: f.slug, checkIn: DATE, checkOut: NEXT, rooms: Array.from({ length: rooms }, () => ({ roomTypeId: f.types[0]!.id, adults: 1 })), guest, expectedTotalCents: rooms * NIGHT, ...over },
		{ db, now: NOW, account: f.account }
	);
const settings = (f: Fixture, over: Record<string, unknown> = {}, actor = f.admin) =>
	executeCommand(UpdatePropertySettings, updatePropertySettings, { name: 'Hotel', address: '', currency: 'USD', timezone: 'UTC', roomPostingMode: 'NIGHTLY', ...over }, { db, actor, now: NOW });
/** Transfer is offered only once a payment inbox is set; `bankTransferDetails` adds the bank option. */
const enableBank = (f: Fixture, details = BANK) => settings(f, { paymentEmail: PAY_EMAIL, bankTransferDetails: details });
const storedBank = async (f: Fixture) => (await executeQuery(GetSetup, getSetup, {}, ctx(f))).property.bankTransferDetails;
const publicBank = async (f: Fixture) =>
	(await executePublicQuery(SearchAvailability, searchAvailability, { property: f.slug, checkIn: DATE, checkOut: NEXT }, { db, now: NOW })).property.transfer?.options.find(
		(o) => o.channel === 'BANK'
	)?.details ?? null;
const bookingsOf = (f: Fixture) => db.select().from(booking).where(eq(booking.propertyId, f.propertyId));
const roomsOf = (f: Fixture) => db.select().from(reservation).where(eq(reservation.propertyId, f.propertyId));
const foliosOf = (f: Fixture) => db.select().from(folio).where(eq(folio.propertyId, f.propertyId));
const detail = async (f: Fixture, reservationId: string) => (await executeQuery(GetReservation, getReservation, { reservationId }, ctx(f))).reservation;
const sold = async (f: Fixture) =>
	(await db.select().from(roomInventoryDaily).where(inArray(roomInventoryDaily.roomTypeId, f.types.map((t) => t.id)))).map((r) => r.soldCount);

describe.skipIf(!TEST_DB_URL)('booking wizard (integration)', () => {
	describe('billing and payment choice', () => {
		it('stores the payment choice and the four billing fields', async () => {
			const f = await std();
			await book(f, billing);
			await enableBank(f);
			await book(f, byBank);
			const rows = await bookingsOf(f);
			expect(rows).toHaveLength(2);
			expect(rows.find((b) => b.paymentChoice === 'PAY_AT_HOTEL')).toMatchObject(billing);
			expect(rows.find((b) => b.paymentChoice === 'BANK_TRANSFER')).toMatchObject(noBilling);
			// a choice only: no folio, so no money recorded
			expect(await foliosOf(f)).toEqual([]);
			const payments = await db.select().from(folioPayment).innerJoin(folio, eq(folio.id, folioPayment.folioId)).where(eq(folio.propertyId, f.propertyId));
			expect(payments).toEqual([]);
		});

		it('defaults to PAY_AT_HOTEL with null billing when nothing is sent', async () => {
			const f = await std();
			await book(f);
			expect((await bookingsOf(f))[0]).toMatchObject({ paymentChoice: 'PAY_AT_HOTEL', ...noBilling });
		});

		it.each(['', '   \n '])('rejects BANK_TRANSFER when the details are %j and writes nothing', async (details) => {
			const f = await std();
			await db.update(property).set({ paymentEmail: PAY_EMAIL, bankTransferDetails: details }).where(eq(property.id, f.propertyId));
			expect(await code(book(f, { ...byBank, ...billing }))).toBe('VALIDATION');
			expect(await bookingsOf(f)).toEqual([]);
			expect(await roomsOf(f)).toEqual([]);
			expect(await db.select().from(guestTable).where(eq(guestTable.propertyId, f.propertyId))).toEqual([]);
			expect(await sold(f)).toEqual([]);
			expect(await db.select().from(auditEvent).where(eq(auditEvent.propertyId, f.propertyId))).toEqual([]);
			expect(await publicBank(f)).toBeNull();
		});

		it('rejects an unknown payment choice and over-long billing values with VALIDATION', async () => {
			const f = await std();
			expect(await code(book(f, { paymentChoice: 'CARD' }))).toBe('VALIDATION');
			for (const [key, max] of [['billingName', 120], ['billingCompany', 160], ['billingAddress', 400], ['billingTaxId', 40]] as const) {
				expect(await code(book(f, { [key]: 'x'.repeat(max + 1) })), key).toBe('VALIDATION');
			}
			expect(await bookingsOf(f)).toEqual([]);
		});

		it("neither enables nor shows another property's bank details", async () => {
			const other = await std();
			await enableBank(other);
			const mine = await std();
			await settings(mine, { paymentEmail: PAY_EMAIL });
			expect(await publicBank(mine)).toBeNull();
			expect(await code(book(mine, byBank))).toBe('VALIDATION');
			expect(await publicBank(other)).toBe(BANK);
		});
	});

	describe('confirm-time conflicts', () => {
		it('reports SOLD_OUT for a sold-out date', async () => {
			const f = await std(1);
			await book(f);
			const e = await failure(book(f));
			expect(e.code).toBe('CONFLICT');
			expect(e.details).toMatchObject({ reason: 'SOLD_OUT', date: DATE });
			expect(await bookingsOf(f)).toHaveLength(1);
			expect(await sold(f)).toEqual([1]);
		});

		it('returns the new total without a reason when the expected total is stale', async () => {
			const f = await std();
			const e = await failure(book(f, { expectedTotalCents: NIGHT - 1 }));
			expect(e.code).toBe('CONFLICT');
			expect(e.details).toEqual({ totalCents: NIGHT });
			expect(await bookingsOf(f)).toEqual([]);
		});
	});

	describe('bank transfer settings', () => {
		it('keeps the details when omitted, clears them on empty string', async () => {
			const f = await std();
			expect(await storedBank(f)).toBe('');
			await settings(f, { paymentEmail: PAY_EMAIL, bankTransferDetails: `  ${BANK}  ` });
			expect(await storedBank(f)).toBe(BANK);
			await settings(f, { name: 'Renamed' });
			expect(await storedBank(f)).toBe(BANK);
			expect(await publicBank(f)).toBe(BANK);
			await settings(f, { bankTransferDetails: '' });
			expect(await storedBank(f)).toBe('');
			expect(await publicBank(f)).toBeNull();
		});

		it('refuses FRONT_DESK and more than 500 characters', async () => {
			const f = await std();
			expect(await code(settings(f, { bankTransferDetails: BANK }, { ...f.admin, role: 'FRONT_DESK' }))).toBe('FORBIDDEN');
			expect(await code(settings(f, { bankTransferDetails: 'x'.repeat(501) }))).toBe('VALIDATION');
			expect(await storedBank(f)).toBe('');
		});
	});

	describe('reservation detail', () => {
		it('shows webBooking on a single-room online booking, without a room group', async () => {
			const f = await std();
			const b = await book(f, billing);
			const r = await detail(f, (await roomsOf(f))[0]!.id);
			expect(r.webBooking).toEqual({ code: b.confirmationCode, paymentChoice: 'PAY_AT_HOTEL', ...billing, ...noTransfer });
			expect(r.booking).toBeNull();
		});

		it('shows the same webBooking on every room of a multi-room booking', async () => {
			const f = await std();
			await enableBank(f);
			const b = await book(f, byBank, 2);
			const views = await Promise.all((await roomsOf(f)).map((r) => detail(f, r.id)));
			expect(views).toHaveLength(2);
			for (const r of views) {
				expect(r.webBooking).toEqual({
					code: b.confirmationCode,
					paymentChoice: 'BANK_TRANSFER',
					...noBilling,
					transferChannel: 'BANK',
					depositDueCents: 2 * NIGHT,
					transferReference: null,
					pendingTotalCents: 2 * NIGHT,
					pendingRooms: 2
				});
				expect(r.booking?.rooms).toHaveLength(2);
			}
		});

		it('is null for a front-desk reservation, and hidden from another property', async () => {
			const f = await std();
			const { reservationId } = await executeCommand(CreateReservation, createFrontDeskReservation, { roomTypeId: f.types[0]!.id, checkIn: DATE, checkOut: NEXT, adults: 1, guest }, ctx(f));
			expect((await detail(f, reservationId)).webBooking).toBeNull();
			expect(await code(detail(await std(), reservationId))).toBe('NOT_FOUND');
		});
	});

	describe('folio billing prefill at check-in', () => {
		const arrive = async (f: Fixture) => {
			const rooms = await roomsOf(f);
			for (const [i, r] of rooms.entries()) {
				await executeCommand(CheckIn, checkIn, { reservationId: r.id, roomUnitId: f.types[0]!.units[i]!.id, idDocumentType: 'Passport', idDocumentNumber: 'P7654321' }, ctx(f));
			}
			return foliosOf(f);
		};
		const today = { checkIn: TODAY, checkOut: addDays(TODAY, 1) };

		it('copies the billing details to the folio of both rooms', async () => {
			const f = await std();
			await book(f, { ...billing, ...today }, 2);
			const folios = await arrive(f);
			expect(folios).toHaveLength(2);
			for (const x of folios) {
				expect(x).toMatchObject({ payerName: 'Zed Payer', companyName: 'Globex Holdings', taxId: 'TIN-555-777', billingAddress: '1 Quay Street, Cebu' });
			}
		});

		it('uses the guest name and leaves the rest empty when there is no billing', async () => {
			const f = await std();
			await book(f, today, 2);
			const folios = await arrive(f);
			expect(folios).toHaveLength(2);
			for (const x of folios) expect(x).toMatchObject({ payerName: 'Ana Cruz', companyName: null, taxId: null, billingAddress: null });
		});
	});

	describe('audit redaction', () => {
		it('keeps billing, company and bank values out of the audit trail', async () => {
			const f = await std();
			await enableBank(f);
			await book(f, { ...billing, ...byBank, checkIn: TODAY, checkOut: addDays(TODAY, 1) });
			const reservationId = (await roomsOf(f))[0]!.id;
			await executeCommand(ConfirmTransfer, confirmTransfer, { reservationId, amountCents: NIGHT, referenceNo: 'GC-7788990011' }, ctx(f));
			const { folioId } = await executeCommand(CheckIn, checkIn, { reservationId, roomUnitId: f.types[0]!.units[0]!.id, idDocumentType: 'Passport', idDocumentNumber: 'P7654321' }, ctx(f));
			// the folio opened at confirmation carries the billing prefill and is reused by check-in
			expect(await foliosOf(f)).toEqual([expect.objectContaining({ id: folioId, payerName: 'Zed Payer', companyName: 'Globex Holdings', taxId: 'TIN-555-777', billingAddress: '1 Quay Street, Cebu' })]);
			await executeCommand(UpdateFolioBilling, updateFolioBilling, { folioId, payerName: 'Quin Sponsor', companyName: 'Initech Ltd', taxId: 'VAT-808', billingAddress: '9 Harbor Road' }, ctx(f));

			const rows = await db.select().from(auditEvent).where(eq(auditEvent.propertyId, f.propertyId));
			for (const command of ['bookingEngine.book', 'setup.updatePropertySettings', 'reservations.confirmTransfer', 'folio.updateBilling']) {
				expect(rows.filter((r) => r.command === command), command).toHaveLength(1);
			}
			const json = JSON.stringify(rows.map((r) => [r.input, r.result]));
			for (const secret of [...Object.values(billing), BANK, 'GC-7788990011', 'GC7788990011', 'Quin Sponsor', 'Initech Ltd', 'VAT-808', '9 Harbor Road']) {
				expect(json, secret).not.toContain(secret);
			}
			expect(rows.find((r) => r.command === 'bookingEngine.book')!.input).toMatchObject({ billingName: '[redacted]', paymentChoice: 'BANK_TRANSFER' });
		});
	});

	describe('calendar for one room type', () => {
		const days = async (f: Fixture, roomTypeId?: string) => {
			const view = await executePublicQuery(GetBookingCalendar, getBookingCalendar, { property: f.slug, roomTypeId }, { db, now: NOW });
			return view.days.filter((d) => d.date === DATE || d.date === NEXT);
		};
		const open = (date: string, fromCents: number) => ({ date, open: true, fromCents, minLos: 1 });

		it('prices and closes by that type only, including when it is booked out', async () => {
			const f = await makeProperty(db, [['Cheap', 8000, 1], ['Dear', 12000, 1]]);
			const [cheap, dear] = [f.types[0]!.id, f.types[1]!.id];
			expect(await days(f, dear)).toEqual([open(DATE, 12000), open(NEXT, 12000)]);
			await book(f, { expectedTotalCents: 8800 });
			expect(await days(f, cheap)).toEqual([{ date: DATE, open: false, fromCents: null, minLos: null }, open(NEXT, 8000)]);
			expect(await days(f, dear)).toEqual([open(DATE, 12000), open(NEXT, 12000)]);
			expect(await days(f)).toEqual([open(DATE, 12000), open(NEXT, 8000)]);
		});

		it("answers NOT_FOUND for another property's room type", async () => {
			const mine = await std();
			const other = await std();
			expect(await code(days(mine, other.types[0]!.id))).toBe('NOT_FOUND');
		});
	});
});
