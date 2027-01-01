/**
 * Booking mails to the guest account and the hotel payment inbox, against a real Postgres. Mail is a capturing Mailer.
 * The rate caps are in memory and keyed by address / property, so each test's own tenant starts with empty buckets.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import type { DB } from './db/client';
import { booking, reservation } from './db/schema';
import { executeCommand, executePublicCommand } from './cqrs/execute';
import type { GuestMail } from './mail';
import { sendBookingReceived, sendTransferOutcome } from './notifications/booking-mail';
import { guest, makeProperty, NOW, openTestDb, TEST_DB_URL, TODAY, type Fixture } from './testkit';
import { addDays } from '$lib/shared/domain/dates';
import type { TransferChannel } from '$lib/shared/domain/enums';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { ConfirmTransfer } from '$lib/features/reservations/confirm-transfer/contract';
import { confirmTransfer } from '$lib/features/reservations/confirm-transfer/handler.server';
import { RejectTransfer } from '$lib/features/reservations/reject-transfer/contract';
import { rejectTransfer } from '$lib/features/reservations/reject-transfer/handler.server';
import { CancelReservation } from '$lib/features/reservations/cancel-reservation/contract';
import { cancelReservationHandler } from '$lib/features/reservations/cancel-reservation/handler.server';
import { CreateReservation } from '$lib/features/reservations/create-reservation/contract';
import { createFrontDeskReservation } from '$lib/features/reservations/create-reservation/handler.server';
import { UploadPaymentQr } from '$lib/features/setup/upload-payment-qr/contract';
import { uploadPaymentQr } from '$lib/features/setup/upload-payment-qr/handler.server';
import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
import { updatePropertySettings } from '$lib/features/setup/update-property-settings/handler.server';
import { UpsertRatePlan } from '$lib/features/setup/upsert-rate-plan/contract';
import { upsertRatePlan } from '$lib/features/setup/upsert-rate-plan/handler.server';

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const IN = '2030-03-10';
const APP_URL = 'https://stay.example.test/pms';
const PAYMENT_EMAIL = 'payments@hotel.test';
const BANK = 'Acme Bank 0099-1234-5678';
/** One night of Std: 100.00 + 10% tax. */
const NIGHT = 11000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);

type Message = Parameters<GuestMail['send']>[0];

function outbox() {
	const sent: Message[] = [];
	const mail: GuestMail = { appUrl: APP_URL, send: async (m) => void sent.push(m) };
	return { mail, sent };
}

const ctx = (f: Fixture) => ({ db, actor: f.admin, now: NOW });

async function hotel(types: [string, number, number][] = [['Std', 10000, 3]]) {
	const f = await makeProperty(db, types);
	await executeCommand(
		UpdatePropertySettings,
		updatePropertySettings,
		{ name: `Hotel ${f.slug}`, address: '', currency: 'USD', timezone: 'UTC', roomPostingMode: 'NIGHTLY', paymentEmail: PAYMENT_EMAIL, bankTransferDetails: BANK },
		ctx(f)
	);
	return f;
}

interface BookOptions {
	/** Null = pay at the hotel. */
	channel?: TransferChannel | null;
	types?: number[];
	nights?: number;
	over?: Record<string, unknown>;
}

/** Books online as the fixture's signed-in guest and returns the stored rows (rooms oldest first). */
async function book(f: Fixture, { channel = null, types = [0], nights = 1, over = {} }: BookOptions = {}) {
	const ack = await executePublicCommand(
		CreateBooking,
		createBooking,
		{
			property: f.slug,
			checkIn: IN,
			checkOut: addDays(IN, nights),
			rooms: types.map((i) => ({ roomTypeId: f.types[i]!.id, adults: 1 })),
			guest,
			paymentChoice: channel ? 'BANK_TRANSFER' : 'PAY_AT_HOTEL',
			...(channel ? { transferChannel: channel } : {}),
			// Base rates of the fixtures are 10000 (first type) and 20000 (second), each + 10% tax.
			expectedTotalCents: types.reduce((sum, i) => sum + (i === 0 ? NIGHT : 2 * NIGHT) * nights, 0),
			...over
		},
		{ db, now: NOW, account: f.account }
	);
	const [b] = await db.select().from(booking).where(eq(booking.confirmationCode, ack.confirmationCode));
	const rooms = await db.select().from(reservation).where(eq(reservation.bookingId, b!.id)).orderBy(asc(reservation.createdAt), asc(reservation.id));
	return { code: ack.confirmationCode, bookingId: b!.id, rooms, id: rooms[0]!.id };
}

const confirm = (f: Fixture, reservationId: string, referenceNo = 'TRX99887766') =>
	executeCommand(ConfirmTransfer, confirmTransfer, { reservationId, amountCents: NIGHT, referenceNo }, ctx(f));
const reject = (f: Fixture, reservationId: string) => executeCommand(RejectTransfer, rejectTransfer, { reservationId }, ctx(f));

const lookup = (f: Fixture, code: string) => `${APP_URL}/book/${f.slug}/confirmation?code=${code}`;
const stored = async (f: Fixture) => ({
	bookings: await db.select().from(booking).where(eq(booking.propertyId, f.propertyId)),
	rooms: await db.select().from(reservation).where(eq(reservation.propertyId, f.propertyId)).orderBy(asc(reservation.id))
});

describe.skipIf(!TEST_DB_URL)('booking mails (integration)', () => {
	describe('booking received', () => {
		it('pay at hotel: one confirmation to the account email with the lookup link, no staff mail', async () => {
			const f = await hotel();
			const b = await book(f, { nights: 2 });
			const { mail, sent } = outbox();
			await sendBookingReceived(db, b.code, mail);
			expect(sent).toEqual([
				{
					to: f.account.email,
					subject: `Booking confirmed ${b.code} - Hotel ${f.slug}`,
					text: [
						`Booking code: ${b.code}`,
						'Stay: Mar 10, 2030 to Mar 12, 2030',
						'Std: $220.00',
						'Total: $220.00',
						'You pay at the hotel.',
						lookup(f, b.code)
					].join('\n\n')
				}
			]);
		});

		it('bank transfer: the guest is told it is not confirmed and how to pay, and the payment inbox is alerted', async () => {
			const f = await hotel();
			const b = await book(f, { channel: 'BANK', nights: 2 });
			const { mail, sent } = outbox();
			await sendBookingReceived(db, b.code, mail);
			expect(sent).toHaveLength(2);
			expect(sent.find((m) => m.to === f.account.email)).toEqual({
				to: f.account.email,
				subject: `Booking received, awaiting payment ${b.code} - Hotel ${f.slug}`,
				text: [
					'Your booking is NOT confirmed yet.',
					`Booking code: ${b.code}`,
					'Stay: Mar 10, 2030 to Mar 12, 2030',
					'Std: $220.00',
					'Total: $220.00',
					'Amount to transfer: $110.00 (first night of each room). The rest is paid at the hotel.',
					'Pay by: Bank transfer',
					BANK,
					`After a successful transfer, email your payment details, including the transaction code (reference number), to ${PAYMENT_EMAIL}.`,
					`Payment instructions and QR code: ${lookup(f, b.code)}`,
					'If you did not make this booking, ignore this email.'
				].join('\n\n')
			});
			expect(sent.find((m) => m.to === PAYMENT_EMAIL)).toEqual({
				to: PAYMENT_EMAIL,
				subject: `Transfer booking awaiting payment ${b.code}`,
				text: [
					`Booking code: ${b.code}`,
					'Channel: Bank transfer',
					'Amount due: $110.00',
					'Arrival: Mar 10, 2030',
					'Rooms: 1',
					`${APP_URL}/reservations/${b.id}`
				].join('\n')
			});
		});

		it('lists every room of a multi-room transfer, sums the deposit and links the alert to the oldest reservation', async () => {
			const f = await hotel([['Std', 10000, 2], ['Dlx', 20000, 2]]);
			const b = await book(f, { channel: 'BANK', types: [0, 1] });
			const { mail, sent } = outbox();
			await sendBookingReceived(db, b.code, mail);
			const toGuest = sent.find((m) => m.to === f.account.email)!.text;
			expect(toGuest).toContain('Std: $110.00');
			expect(toGuest).toContain('Dlx: $220.00');
			expect(toGuest).toContain('Total: $330.00');
			expect(toGuest).toContain('Amount to transfer: $330.00');
			const alert = sent.find((m) => m.to === PAYMENT_EMAIL)!.text;
			expect(alert).toContain('Amount due: $330.00');
			expect(alert).toContain('Rooms: 2');
			expect(alert.endsWith(`${APP_URL}/reservations/${b.id}`)).toBe(true);
		});

		it('leaves the bank details out of a GCash mail', async () => {
			const f = await hotel();
			await executeCommand(UploadPaymentQr, uploadPaymentQr, { channel: 'GCASH', imageData: PNG.toString('base64') }, ctx(f));
			const b = await book(f, { channel: 'GCASH' });
			const { mail, sent } = outbox();
			await sendBookingReceived(db, b.code, mail);
			const toGuest = sent.find((m) => m.to === f.account.email)!.text;
			expect(toGuest).toContain('Pay by: GCash');
			expect(toGuest).not.toContain(BANK);
		});

		it('without a payment email sends the guest to the front desk and alerts nobody', async () => {
			const f = await hotel();
			const b = await book(f, { channel: 'BANK' });
			await executeCommand(
				UpdatePropertySettings,
				updatePropertySettings,
				{ name: 'Hotel', address: '', currency: 'USD', timezone: 'UTC', roomPostingMode: 'NIGHTLY', paymentEmail: '', bankTransferDetails: BANK },
				ctx(f)
			);
			const { mail, sent } = outbox();
			await sendBookingReceived(db, b.code, mail);
			expect(sent.map((m) => m.to)).toEqual([f.account.email]);
			expect(sent[0]!.text).toContain('After a successful transfer, contact the front desk with your transaction code.');

			await reject(f, b.id);
			await sendTransferOutcome(db, b.id, 'REJECTED', mail);
			expect(sent[1]!.text).toContain('If you already paid, contact the front desk with your transaction code.');
		});
	});

	describe('guest-typed values', () => {
		it('puts none of them in any subject or body and never mails the contact email', async () => {
			const f = await hotel();
			const typed = {
				firstName: 'Zzfirstmarker',
				lastName: 'Zzlastmarker',
				email: 'zzcontactmarker@evil.test',
				phone: '+63 917 555 0199',
				notes: 'Zznotesmarker',
				billingName: 'Zzbillname',
				billingCompany: 'Zzbillcompany',
				billingAddress: 'Zzbilladdress',
				billingTaxId: 'Zzbilltax'
			};
			const { firstName, lastName, email, phone, ...rest } = typed;
			const over = { guest: { firstName, lastName, email, phone }, ...rest };
			const paid = await book(f, { over });
			const confirmed = await book(f, { channel: 'BANK', over });
			const rejected = await book(f, { channel: 'BANK', over });
			const { mail, sent } = outbox();
			await sendBookingReceived(db, paid.code, mail);
			await sendBookingReceived(db, confirmed.code, mail);
			await confirm(f, confirmed.id);
			await sendTransferOutcome(db, confirmed.id, 'CONFIRMED', mail);
			await reject(f, rejected.id);
			await sendTransferOutcome(db, rejected.id, 'REJECTED', mail);

			// pay-at-hotel, transfer received + alert, confirmed, rejected
			expect(sent).toHaveLength(5);
			const content = sent.map((m) => `${m.subject}\n${m.text}`).join('\n').toLowerCase();
			for (const value of Object.values(typed)) expect(content, value).not.toContain(value.toLowerCase());
			expect(new Set(sent.map((m) => m.to))).toEqual(new Set([f.account.email, PAYMENT_EMAIL]));
		});
	});

	describe('transfer outcome', () => {
		it('confirmed: tells the account email, without the transaction code', async () => {
			const f = await hotel();
			const b = await book(f, { channel: 'BANK' });
			await confirm(f, b.id);
			const { mail, sent } = outbox();
			await sendTransferOutcome(db, b.id, 'CONFIRMED', mail);
			expect(sent).toEqual([
				{
					to: f.account.email,
					subject: `Booking confirmed ${b.code} - Hotel ${f.slug}`,
					text: [
						'We received your payment. Your booking is confirmed.',
						`Booking code: ${b.code}`,
						'Stay: Mar 10, 2030 to Mar 11, 2030',
						'Std: $110.00',
						'Total: $110.00',
						lookup(f, b.code)
					].join('\n\n')
				}
			]);
			expect(sent[0]!.text).not.toContain('TRX99887766');
		});

		it('confirmed: leaves out rooms cancelled since', async () => {
			const f = await hotel([['Std', 10000, 2], ['Dlx', 20000, 2]]);
			const b = await book(f, { channel: 'BANK', types: [0, 1] });
			await confirm(f, b.id);
			const dlx = b.rooms.find((r) => r.roomTypeId === f.types[1]!.id)!;
			await executeCommand(CancelReservation, cancelReservationHandler, { reservationId: dlx.id }, ctx(f));
			const { mail, sent } = outbox();
			await sendTransferOutcome(db, b.id, 'CONFIRMED', mail);
			expect(sent).toHaveLength(1);
			expect(sent[0]!.text).not.toContain('Dlx');
			expect(sent[0]!.text).toContain('Total: $110.00');
		});

		it('rejected: tells the account email the rooms were released', async () => {
			const f = await hotel();
			const b = await book(f, { channel: 'BANK' });
			await reject(f, b.id);
			const { mail, sent } = outbox();
			await sendTransferOutcome(db, b.id, 'REJECTED', mail);
			expect(sent).toEqual([
				{
					to: f.account.email,
					subject: `Booking not confirmed ${b.code} - Hotel ${f.slug}`,
					text: [
						'We could not confirm your transfer, so the rooms were released.',
						`Booking code: ${b.code}`,
						'Stay: Mar 10, 2030 to Mar 11, 2030',
						'Std: $110.00',
						'Total: $110.00',
						`If you already paid, email your transaction code to ${PAYMENT_EMAIL}.`
					].join('\n\n')
				}
			]);
		});
	});

	describe('additional guests', () => {
		it('lists the price lines under the room that has them, adding up to its total', async () => {
			const f = await hotel([['Std', 10000, 2], ['Dlx', 20000, 2]]);
			await executeCommand(
				UpsertRatePlan,
				upsertRatePlan,
				{ roomTypeId: f.types[0]!.id, name: 'Standard rate', code: 'STD', includedOccupancy: 2, extraAdultCents: 2500, isDefault: true },
				ctx(f)
			);
			// Three adults, two included: (100.00 + 25.00) x 2 nights + 10% tax.
			const b = await book(f, { nights: 2, over: { rooms: [{ roomTypeId: f.types[0]!.id, adults: 3 }], expectedTotalCents: 27500 } });
			const lines = ['  Base rate, 2 nights: $200.00', '  1 additional adult × $25.00 × 2 nights: $50.00', '  Taxes: $25.00'];
			const { mail, sent } = outbox();
			await sendBookingReceived(db, b.code, mail);
			expect(sent.map((m) => m.text)).toEqual([
				[
					`Booking code: ${b.code}`,
					'Stay: Mar 10, 2030 to Mar 12, 2030',
					['Std: $275.00', ...lines].join('\n'),
					'Total: $275.00',
					'You pay at the hotel.',
					lookup(f, b.code)
				].join('\n\n')
			]);

			// In a two-room booking only the room with the additional guest is broken down.
			const two = await book(f, {
				over: {
					rooms: [{ roomTypeId: f.types[0]!.id, adults: 3 }, { roomTypeId: f.types[1]!.id, adults: 1 }],
					expectedTotalCents: 13750 + 22000
				}
			});
			await sendBookingReceived(db, two.code, mail);
			const text = sent[1]!.text;
			expect(text).toContain(['Std: $137.50', '  Base rate, 1 night: $100.00', '  1 additional adult × $25.00 × 1 night: $25.00', '  Taxes: $12.50'].join('\n'));
			expect(text.split('\n').filter((l) => l.startsWith('  '))).toHaveLength(3);
			expect(text).toContain('Dlx: $220.00');
			expect(text).toContain('Total: $357.50');
		});
	});

	describe('rate caps', () => {
		it('skips the sixth guest mail to an address within the hour, received or outcome, but still alerts staff', async () => {
			const f = await hotel();
			const b = await book(f, { channel: 'BANK' });
			const { mail, sent } = outbox();
			const toGuest = () => sent.filter((m) => m.to === f.account.email).length;
			const alerts = () => sent.filter((m) => m.to === PAYMENT_EMAIL).length;
			for (let i = 0; i < 3; i++) await sendBookingReceived(db, b.code, mail);
			await reject(f, b.id);
			for (let i = 0; i < 2; i++) await sendTransferOutcome(db, b.id, 'REJECTED', mail);
			expect([toGuest(), alerts()]).toEqual([5, 3]);

			await sendBookingReceived(db, b.code, mail);
			expect([toGuest(), alerts()]).toEqual([5, 4]);
			await sendTransferOutcome(db, b.id, 'REJECTED', mail);
			expect([toGuest(), alerts()]).toEqual([5, 4]);

			// Another address has its own bucket.
			const other = await hotel();
			const o = await book(other);
			await sendBookingReceived(db, o.code, mail);
			expect(sent.at(-1)!.to).toBe(other.account.email);
		});

		it('stops staff alerts after 30 per property within the hour', async () => {
			const f = await hotel();
			const b = await book(f, { channel: 'BANK' });
			const { mail, sent } = outbox();
			for (let i = 0; i < 31; i++) await sendBookingReceived(db, b.code, mail);
			expect(sent.filter((m) => m.to === PAYMENT_EMAIL)).toHaveLength(30);
			expect(sent.filter((m) => m.to === f.account.email)).toHaveLength(5);
		});
	});

	describe('nothing to send', () => {
		it('sends nothing for an unknown booking code or reservation id', async () => {
			const { mail, sent } = outbox();
			await sendBookingReceived(db, 'NOPE-CODE', mail);
			await sendTransferOutcome(db, '00000000-0000-4000-8000-000000000000', 'CONFIRMED', mail);
			expect(sent).toEqual([]);
		});

		it('sends nothing for a front-desk reservation', async () => {
			const f = await hotel();
			const r = await executeCommand(
				CreateReservation,
				createFrontDeskReservation,
				{ roomTypeId: f.types[0]!.id, checkIn: TODAY, checkOut: addDays(TODAY, 1), adults: 1, guest },
				ctx(f)
			);
			const { mail, sent } = outbox();
			await sendBookingReceived(db, r.confirmationCode, mail);
			await sendTransferOutcome(db, r.reservationId, 'CONFIRMED', mail);
			await sendTransferOutcome(db, r.reservationId, 'REJECTED', mail);
			expect(sent).toEqual([]);
		});

		it('sends nothing for a booking without a guest account', async () => {
			const f = await hotel();
			const b = await book(f, { channel: 'BANK' });
			await db.update(booking).set({ guestAccountId: null }).where(eq(booking.id, b.bookingId));
			const { mail, sent } = outbox();
			await sendBookingReceived(db, b.code, mail);
			await sendTransferOutcome(db, b.id, 'REJECTED', mail);
			expect(sent).toEqual([]);
		});
	});

	describe('send failures', () => {
		const down = () => Object.assign(new Error('smtp down'), { code: 'ECONNECTION' });

		it.each(['guest', 'staff'] as const)('rejects when the %s send fails, after the other send finished, changing nothing', async (failing) => {
			const f = await hotel();
			const b = await book(f, { channel: 'BANK' });
			const before = await stored(f);
			const failTo = failing === 'guest' ? f.account.email : PAYMENT_EMAIL;
			const delivered: string[] = [];
			const mail: GuestMail = {
				appUrl: APP_URL,
				send: async ({ to }) => {
					if (to === failTo) throw down();
					await new Promise((resolve) => setTimeout(resolve, 20));
					delivered.push(to);
				}
			};
			await expect(sendBookingReceived(db, b.code, mail)).rejects.toThrow('smtp down');
			expect(delivered).toEqual([failing === 'guest' ? PAYMENT_EMAIL : f.account.email]);
			expect(await stored(f)).toEqual(before);
		});

		it('rejects when an outcome mail fails and leaves the confirmed booking as it was', async () => {
			const f = await hotel();
			const b = await book(f, { channel: 'BANK' });
			await confirm(f, b.id);
			const before = await stored(f);
			const mail: GuestMail = {
				appUrl: APP_URL,
				send: async () => {
					throw down();
				}
			};
			await expect(sendTransferOutcome(db, b.id, 'CONFIRMED', mail)).rejects.toThrow('smtp down');
			expect(await stored(f)).toEqual(before);
			expect(before.rooms.map((r) => r.status)).toEqual(['CONFIRMED']);
		});
	});
});
