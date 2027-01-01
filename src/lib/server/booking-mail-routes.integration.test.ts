/**
 * The route adapters that send booking mails, called through their exported POST against a real Postgres.
 * Only the environment is replaced: DATABASE_URL points at the test database and `guestMail` returns a capturing Mailer.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import { asc, eq } from 'drizzle-orm';
import type { DB } from './db/client';
import { booking, reservation } from './db/schema';
import { getDb } from './db';
import type { Actor } from './cqrs/actor';
import { executeCommand, executePublicCommand } from './cqrs/execute';
import type { GuestAccount } from './auth/guest-session';
import type { GuestMail } from './mail';
import { guest, makeProperty, NOW, openTestDb, TEST_DB_URL, type Fixture } from './testkit';
import { addDays } from '$lib/shared/domain/dates';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { HoldRooms } from '$lib/features/booking-engine/hold-rooms/contract';
import { holdRooms } from '$lib/features/booking-engine/hold-rooms/handler.server';
import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
import { updatePropertySettings } from '$lib/features/setup/update-property-settings/handler.server';
import { POST as bookRoute } from '../../routes/api/public/bookings/+server';
import { POST as confirmRoute } from '../../routes/api/reservations/confirm-transfer/+server';
import { POST as rejectRoute } from '../../routes/api/reservations/reject-transfer/+server';

/** `current` is what `guestMail()` answers; `lookups` counts how often an adapter asked. */
const mailbox = vi.hoisted(() => ({ current: null as GuestMail | null, lookups: 0 }));

const env = vi.hoisted((): Record<string, string | undefined> => ({ DATABASE_URL: process.env.TEST_DATABASE_URL }));
vi.mock('$env/dynamic/private', () => ({ env }));
vi.mock('$lib/server/config', () => ({
	guestMail: () => {
		mailbox.lookups += 1;
		return mailbox.current;
	}
}));

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => {
	if (!TEST_DB_URL) return;
	await (getDb() as unknown as { $client: { end: () => Promise<void> } }).$client.end();
	await close();
});
afterEach(() => {
	mailbox.current = null;
	mailbox.lookups = 0;
	delete env.LOCAL_BOOKING_LIMIT;
	vi.restoreAllMocks();
});

const IN = '2030-03-10';
/** One night of Std: 100.00 + 10% tax. */
const NIGHT = 11000;

type Message = Parameters<GuestMail['send']>[0];

function capture(send?: GuestMail['send']) {
	const sent: Message[] = [];
	mailbox.current = {
		appUrl: 'https://stay.example.test',
		send: async (m) => {
			sent.push(m);
			await send?.(m);
		}
	};
	return sent;
}

/** Lets any already-scheduled after-commit callback run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

interface Caller {
	actor?: Actor;
	account?: GuestAccount;
	headers?: Record<string, string>;
	/** Address the site was opened at. */
	origin?: string;
}

async function post(route: RequestHandler, body: unknown, { actor, account, headers, origin = 'https://stay.example.test' }: Caller) {
	// A fresh address per call keeps the route's per-address rate limit out of the way.
	const address = randomUUID();
	const response = await route({
		url: new URL('/api', origin),
		request: new Request('http://test/api', {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify(body)
		}),
		getClientAddress: () => address,
		locals: { actor: actor ?? null, guestAccount: account ?? null }
	} as unknown as RequestEvent);
	return { status: response.status, body: (await response.json()) as { ok: boolean; data?: Record<string, unknown> } };
}

async function hotel() {
	const f = await makeProperty(db, [['Std', 10000, 3]]);
	await executeCommand(
		UpdatePropertySettings,
		updatePropertySettings,
		{
			name: `Hotel ${f.slug}`,
			address: '',
			currency: 'USD',
			timezone: 'UTC',
			roomPostingMode: 'NIGHTLY',
			paymentEmail: 'payments@hotel.test',
			bankTransferDetails: 'Acme Bank 0099-1234-5678'
		},
		{ db, actor: f.admin, now: NOW }
	);
	return f;
}

const bookingBody = (f: Fixture, over: Record<string, unknown> = {}) => ({
	property: f.slug,
	checkIn: IN,
	checkOut: addDays(IN, 1),
	rooms: [{ roomTypeId: f.types[0]!.id, adults: 1 }],
	guest,
	paymentChoice: 'PAY_AT_HOTEL',
	expectedTotalCents: NIGHT,
	...over
});

/** A PENDING bank transfer booking made through the executor, so no mail is sent for it. */
async function pendingTransfer(f: Fixture) {
	const ack = await executePublicCommand(
		CreateBooking,
		createBooking,
		bookingBody(f, { paymentChoice: 'BANK_TRANSFER', transferChannel: 'BANK' }),
		{ db, now: NOW, account: f.account }
	);
	const [b] = await db.select().from(booking).where(eq(booking.confirmationCode, ack.confirmationCode));
	const [room] = await db.select().from(reservation).where(eq(reservation.bookingId, b!.id)).orderBy(asc(reservation.id));
	return { code: ack.confirmationCode, id: room!.id };
}

const statusOf = async (reservationId: string) =>
	(await db.select({ status: reservation.status }).from(reservation).where(eq(reservation.id, reservationId)))[0]!.status;

describe.skipIf(!TEST_DB_URL)('booking mail routes (integration)', () => {
	describe('POST /api/public/bookings', () => {
		it('answers 201 without waiting for the mail, sends one to the account and nothing on a replay of the hold', async () => {
			const f = await hotel();
			const holdId = randomUUID();
			await executePublicCommand(
				HoldRooms,
				holdRooms,
				{ property: f.slug, holdId, checkIn: IN, checkOut: addDays(IN, 1), roomTypeIds: [f.types[0]!.id] },
				{ db, now: NOW }
			);
			let release!: () => void;
			const gate = new Promise<void>((resolve) => (release = resolve));
			const sent = capture(() => gate);

			const first = await post(bookRoute, bookingBody(f, { holdId }), { account: f.account });
			expect(first.status).toBe(201);
			expect(first.body.ok).toBe(true);
			// The send is still blocked, so the response did not wait for it.
			await vi.waitFor(() => expect(sent).toHaveLength(1));
			release();
			const code = first.body.data!.confirmationCode as string;
			expect(sent[0]!.to).toBe(f.account.email);
			expect(sent[0]!.subject).toBe(`Booking confirmed ${code} - Hotel ${f.slug}`);

			const again = await post(bookRoute, bookingBody(f, { holdId }), { account: f.account });
			expect(again.status).toBe(201);
			expect(again.body.data).toEqual({ ...first.body.data, replayed: true });
			await settle();
			expect(mailbox.lookups).toBe(1);
			expect(sent).toHaveLength(1);
		});

		it('sends nothing when the command fails', async () => {
			const f = await hotel();
			const sent = capture();
			const res = await post(bookRoute, bookingBody(f, { expectedTotalCents: NIGHT - 1 }), { account: f.account });
			expect(res.status).toBe(409);
			await settle();
			expect(mailbox.lookups).toBe(0);
			expect(sent).toEqual([]);
		});

		it('follows LOCAL_BOOKING_LIMIT at localhost and ignores it at any other address', async () => {
			env.LOCAL_BOOKING_LIMIT = '1';
			const second = async (origin: string) => {
				const f = await hotel();
				expect((await post(bookRoute, bookingBody(f), { account: f.account, origin })).status).toBe(201);
				return (await post(bookRoute, bookingBody(f), { account: f.account, origin })).status;
			};
			expect(await second('http://localhost:8088')).toBe(409);
			expect(await second('https://stay.example.test')).toBe(201);
		});

		it('still books when mail is off', async () => {
			const f = await hotel();
			const res = await post(bookRoute, bookingBody(f), { account: f.account });
			expect(res.status).toBe(201);
			await settle();
			expect(mailbox.lookups).toBe(1);
		});
	});

	describe('POST /api/reservations/confirm-transfer', () => {
		it('sends one confirmation and nothing when the Idempotency-Key is repeated', async () => {
			const f = await hotel();
			const b = await pendingTransfer(f);
			const sent = capture();
			const body = { reservationId: b.id, amountCents: NIGHT, referenceNo: 'TRX99887766' };
			const caller = { actor: f.admin, headers: { 'idempotency-key': randomUUID() } };

			const first = await post(confirmRoute, body, caller);
			expect(first.status).toBe(200);
			expect(first.body.data).toEqual({ reservationId: b.id, confirmedRooms: 1 });
			await vi.waitFor(() => expect(sent).toHaveLength(1));
			expect(sent[0]!.to).toBe(f.account.email);
			expect(sent[0]!.subject).toBe(`Booking confirmed ${b.code} - Hotel ${f.slug}`);
			expect(sent[0]!.text).toContain('We received your payment.');

			const again = await post(confirmRoute, body, caller);
			expect(again.status).toBe(200);
			expect(again.body.data).toMatchObject({ reservationId: b.id, confirmedRooms: 1 });
			await settle();
			expect(mailbox.lookups).toBe(1);
			expect(sent).toHaveLength(1);
		});
	});

	describe('POST /api/reservations/reject-transfer', () => {
		it('sends one rejection to the account', async () => {
			const f = await hotel();
			const b = await pendingTransfer(f);
			const sent = capture();
			const res = await post(rejectRoute, { reservationId: b.id }, { actor: f.admin });
			expect(res.status).toBe(200);
			await vi.waitFor(() => expect(sent).toHaveLength(1));
			await settle();
			expect(sent).toHaveLength(1);
			expect(sent[0]!.to).toBe(f.account.email);
			expect(sent[0]!.subject).toBe(`Booking not confirmed ${b.code} - Hotel ${f.slug}`);
		});

		it('stays ok when the mailer fails, and logs the error code without the address', async () => {
			const f = await hotel();
			const b = await pendingTransfer(f);
			const log = vi.spyOn(console, 'error').mockImplementation(() => {});
			const sent = capture(async () => {
				throw Object.assign(new Error(`cannot deliver to ${f.account.email}`), { code: 'ECONNECTION' });
			});

			const res = await post(rejectRoute, { reservationId: b.id }, { actor: f.admin });
			expect(res.status).toBe(200);
			expect(res.body).toEqual({ ok: true, data: { reservationId: b.id, cancelledRooms: 1 } });
			await vi.waitFor(() => expect(log).toHaveBeenCalledTimes(1));
			expect(log.mock.calls[0]).toEqual(['[after-commit] reservations.rejectTransfer failed', 'ECONNECTION']);
			expect(sent).toHaveLength(1);
			expect(await statusOf(b.id)).toBe('CANCELLED');
		});
	});
});
