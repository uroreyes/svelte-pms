/** Staff-side idempotency: a retried keyed command has exactly one effect and replays the original ack. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { DB } from './db/client';
import { auditEvent, folio, folioItem, folioPayment, idempotencyKey, photo, reservation, roomInventoryDaily, taxRule } from './db/schema';
import type { Actor } from './cqrs/actor';
import { staffCommand } from './cqrs/endpoint';
import { DomainError } from './cqrs/errors';
import { executeCommand } from './cqrs/execute';
import { addStaff, guest, makeProperty, NOW, openTestDb, TEST_DB_URL, TEST_PII_KEYRING, TODAY, type Fixture } from './testkit';
import { CheckIn } from '$lib/features/front-desk/check-in/contract';
import { makeCheckIn } from '$lib/features/front-desk/check-in/handler.server';
import { OpenSplitFolio } from '$lib/features/folio/open-split-folio/contract';
import { openSplitFolio } from '$lib/features/folio/open-split-folio/handler.server';
import { PostCharge } from '$lib/features/folio/post-charge/contract';
import { postCharge } from '$lib/features/folio/post-charge/handler.server';
import { RecordPayment } from '$lib/features/folio/record-payment/contract';
import { recordPayment } from '$lib/features/folio/record-payment/handler.server';
import { RefundPayment } from '$lib/features/folio/refund-payment/contract';
import { refundPayment } from '$lib/features/folio/refund-payment/handler.server';
import { CreateReservation } from '$lib/features/reservations/create-reservation/contract';
import { createFrontDeskReservation } from '$lib/features/reservations/create-reservation/handler.server';
import { UpdatePhoto } from '$lib/features/setup/update-photo/contract';
import { updatePhoto } from '$lib/features/setup/update-photo/handler.server';
import { UploadPhoto } from '$lib/features/setup/upload-photo/contract';
import { uploadPhoto } from '$lib/features/setup/upload-photo/handler.server';
import { UpsertTaxRule } from '$lib/features/setup/upsert-tax-rule/contract';
import { upsertTaxRule } from '$lib/features/setup/upsert-tax-rule/handler.server';
import { SetRoomStatus } from '$lib/features/housekeeping/set-room-status/contract';
import { setRoomStatus } from '$lib/features/housekeeping/set-room-status/handler.server';

// getDb() reads $env (a snapshot of .env, not process.env): point the HTTP adapter at the real test DB.
vi.mock('$env/dynamic/private', () => ({ env: { DATABASE_URL: process.env.TEST_DATABASE_URL } }));

const checkIn = makeCheckIn(() => TEST_PII_KEYRING);
const imageData = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const ctx = (actor: Actor, key?: string) => ({ db, actor, now: NOW, idempotencyKey: key });

async function code(p: Promise<unknown>) {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return (e as DomainError).code;
}

const property = () => makeProperty(db, [['Std', 10000, 5]]);

const booking = (f: Fixture) => ({ roomTypeId: f.types[0]!.id, checkIn: TODAY, checkOut: '2030-03-03', adults: 1, guest });
const book = (f: Fixture, key?: string) => executeCommand(CreateReservation, createFrontDeskReservation, booking(f), ctx(f.admin, key));

/** Checked-in guest with a 5500 (5000 + 10% tax) incidental on the folio. */
async function inHouse() {
	const f = await property();
	const { reservationId } = await book(f);
	const { folioId } = await executeCommand(
		CheckIn,
		checkIn,
		{ reservationId, roomUnitId: f.types[0]!.units[0]!.id, idDocumentType: 'ID', idDocumentNumber: '99' },
		ctx(f.admin)
	);
	await executeCommand(PostCharge, postCharge, charge(folioId), ctx(f.admin));
	return { f, reservationId, folioId };
}

const charge = (folioId: string) => ({
	folioId,
	quantity: 1,
	line: { kind: 'custom' as const, category: 'MINIBAR' as const, description: 'Snack', unitPriceCents: 5000 }
});
const payment = (folioId: string, amountCents = 2000) => ({ folioId, method: 'CASH' as const, amountCents });
const pay = (actor: Actor, folioId: string, key?: string, amountCents?: number) =>
	executeCommand(RecordPayment, recordPayment, payment(folioId, amountCents), ctx(actor, key));

const balance = async (folioId: string) => (await db.select().from(folio).where(eq(folio.id, folioId)))[0]!.balanceCents;
const payments = (folioId: string) => db.select().from(folioPayment).where(eq(folioPayment.folioId, folioId));
const items = (folioId: string) => db.select().from(folioItem).where(eq(folioItem.folioId, folioId));
const reservations = (f: Fixture) => db.select().from(reservation).where(eq(reservation.propertyId, f.propertyId));
const soldCounts = async (f: Fixture) =>
	(await db.select().from(roomInventoryDaily).where(eq(roomInventoryDaily.roomTypeId, f.types[0]!.id)).orderBy(asc(roomInventoryDaily.date))).map(
		(r) => r.soldCount
	);
const audits = async (f: Fixture, command: string) =>
	(await db.select().from(auditEvent).where(and(eq(auditEvent.propertyId, f.propertyId), eq(auditEvent.command, command)))).length;
const keyRows = (f: Fixture) => db.select().from(idempotencyKey).where(eq(idempotencyKey.propertyId, f.propertyId));

describe.skipIf(!TEST_DB_URL)('idempotency (integration)', () => {
	describe('a retry with the same key has one effect', () => {
		it('postCharge: one ledger row, same ids, replayed ack, one audit event', async () => {
			const { f, folioId } = await inHouse();
			const before = { balance: await balance(folioId), items: (await items(folioId)).length, audits: await audits(f, 'folio.postCharge') };
			const key = randomUUID();
			const run = () => executeCommand(PostCharge, postCharge, charge(folioId), ctx(f.admin, key));
			const first = await run();
			const second = await run();

			expect(first).not.toHaveProperty('replayed');
			expect(second).toEqual({ ...first, replayed: true });
			expect(first.totalCents).toBe(5500);
			expect((await items(folioId)).length).toBe(before.items + 1);
			expect(await balance(folioId)).toBe(before.balance + 5500);
			expect(await audits(f, 'folio.postCharge')).toBe(before.audits + 1);
		});

		it('recordPayment (partial): paid once', async () => {
			const { f, folioId } = await inHouse();
			const before = await balance(folioId);
			const key = randomUUID();
			const first = await pay(f.admin, folioId, key);
			const second = await pay(f.admin, folioId, key);

			expect(second).toEqual({ ...first, replayed: true });
			expect(first.balanceCents).toBe(before - 2000);
			expect((await payments(folioId)).map((p) => [p.id, p.amountCents])).toEqual([[first.paymentId, 2000]]);
			expect(await balance(folioId)).toBe(before - 2000);
			expect(await audits(f, 'folio.recordPayment')).toBe(1);
		});

		it('refundPayment (partial): refunded once', async () => {
			const { f, folioId } = await inHouse();
			const { paymentId } = await pay(f.admin, folioId);
			const before = await balance(folioId);
			const key = randomUUID();
			const run = () => executeCommand(RefundPayment, refundPayment, { paymentId, amountCents: 500, reason: 'Overcharged' }, ctx(f.admin, key));
			const first = await run();
			const second = await run();

			expect(second).toEqual({ ...first, replayed: true });
			expect((await payments(folioId)).filter((p) => p.kind === 'REFUND').map((p) => [p.id, p.amountCents])).toEqual([[first.refundId, -500]]);
			expect(await balance(folioId)).toBe(before + 500);
			expect(await audits(f, 'folio.refundPayment')).toBe(1);
		});

		it('reservations.create: one reservation, one room consumed per night', async () => {
			const f = await property();
			const key = randomUUID();
			const first = await book(f, key);
			const second = await book(f, key);

			expect(second).toEqual({ ...first, replayed: true });
			expect(first.totalCents).toBe(22000);
			expect((await reservations(f)).map((r) => r.id)).toEqual([first.reservationId]);
			expect(await soldCounts(f)).toEqual([1, 1]);
			expect(await audits(f, 'reservations.create')).toBe(1);
		});

		it('openSplit: one extra folio', async () => {
			const { f, reservationId } = await inHouse();
			const key = randomUUID();
			const run = () => executeCommand(OpenSplitFolio, openSplitFolio, { reservationId, label: 'Company', payerName: 'Acme' }, ctx(f.admin, key));
			const first = await run();
			expect(await run()).toEqual({ ...first, replayed: true });
			expect(await db.select().from(folio).where(eq(folio.reservationId, reservationId))).toHaveLength(2);
		});

		it('upsertTaxRule (create): one rule', async () => {
			const f = await property();
			const key = randomUUID();
			const run = () => executeCommand(UpsertTaxRule, upsertTaxRule, { name: 'VAT', kind: 'PERCENT', rateBp: 1200 }, ctx(f.admin, key));
			const first = await run();
			expect(await run()).toEqual({ ...first, replayed: true });
			expect((await db.select().from(taxRule).where(eq(taxRule.propertyId, f.propertyId))).map((r) => r.id)).toEqual([first.taxRuleId]);
		});

		it('uploadPhoto: one photo', async () => {
			const f = await property();
			const key = randomUUID();
			const run = () => executeCommand(UploadPhoto, uploadPhoto, { roomTypeId: null, alt: 'Lobby', imageData }, ctx(f.admin, key));
			const first = await run();
			expect(await run()).toEqual({ ...first, replayed: true });
			expect((await db.select({ id: photo.id }).from(photo).where(eq(photo.propertyId, f.propertyId))).map((p) => p.id)).toEqual([first.photoId]);
		});

		it('updatePhoto move: the photo moves one step only', async () => {
			const f = await property();
			const ids: string[] = [];
			for (const alt of ['a', 'b', 'c']) {
				ids.push((await executeCommand(UploadPhoto, uploadPhoto, { roomTypeId: null, alt, imageData }, ctx(f.admin))).photoId);
			}
			const key = randomUUID();
			const run = () => executeCommand(UpdatePhoto, updatePhoto, { photoId: ids[2]!, move: 'earlier' }, ctx(f.admin, key));
			const first = await run();
			expect(await run()).toEqual({ ...first, replayed: true });

			const order = await db.select({ alt: photo.alt }).from(photo).where(eq(photo.propertyId, f.propertyId)).orderBy(asc(photo.sortOrder));
			expect(order.map((p) => p.alt)).toEqual(['a', 'c', 'b']);
		});
	});

	describe('concurrent twins', () => {
		it('recordPayment: all fulfil, one payment', async () => {
			const { f, folioId } = await inHouse();
			const before = await balance(folioId);
			const key = randomUUID();
			const results = await Promise.all(Array.from({ length: 5 }, () => pay(f.admin, folioId, key)));

			expect(new Set(results.map((r) => r.paymentId)).size).toBe(1);
			expect(results.filter((r) => !('replayed' in r))).toHaveLength(1);
			expect(await payments(folioId)).toHaveLength(1);
			expect(await balance(folioId)).toBe(before - 2000);
			expect(await audits(f, 'folio.recordPayment')).toBe(1);
		});

		it('reservations.create: all fulfil, one reservation', async () => {
			const f = await property();
			const key = randomUUID();
			const results = await Promise.all(Array.from({ length: 5 }, () => book(f, key)));

			expect(new Set(results.map((r) => r.reservationId)).size).toBe(1);
			expect(results.filter((r) => !('replayed' in r))).toHaveLength(1);
			expect(await reservations(f)).toHaveLength(1);
			expect(await soldCounts(f)).toEqual([1, 1]);
		});
	});

	describe('deliberate repeats', () => {
		it('a new key with the same input records again', async () => {
			const { f, folioId } = await inHouse();
			await pay(f.admin, folioId, randomUUID());
			await pay(f.admin, folioId, randomUUID());
			expect(await payments(folioId)).toHaveLength(2);
		});

		it('without a key every call records', async () => {
			const { f, folioId } = await inHouse();
			await pay(f.admin, folioId);
			await pay(f.admin, folioId);
			expect(await payments(folioId)).toHaveLength(2);
			expect((await keyRows(f)).length).toBe(0);
		});
	});

	describe('key reuse and failures', () => {
		it('same key with another amount or on another command is a CONFLICT and writes nothing', async () => {
			const { f, folioId } = await inHouse();
			const key = randomUUID();
			await pay(f.admin, folioId, key);
			const before = { balance: await balance(folioId), items: (await items(folioId)).length };

			expect(await code(pay(f.admin, folioId, key, 2001))).toBe('CONFLICT');
			expect(await code(executeCommand(PostCharge, postCharge, charge(folioId), ctx(f.admin, key)))).toBe('CONFLICT');
			expect(await payments(folioId)).toHaveLength(1);
			expect((await items(folioId)).length).toBe(before.items);
			expect(await balance(folioId)).toBe(before.balance);
		});

		it('a failed first try stores nothing; the same key runs once the cause is fixed', async () => {
			const { f, folioId } = await inHouse();
			const key = randomUUID();
			const tooMuch = (await balance(folioId)) + 100;

			expect(await code(pay(f.admin, folioId, key, tooMuch))).toBe('CONFLICT');
			expect(await keyRows(f)).toHaveLength(0);
			expect(await payments(folioId)).toHaveLength(0);
			expect(await audits(f, 'folio.recordPayment')).toBe(0);

			await executeCommand(PostCharge, postCharge, charge(folioId), ctx(f.admin));
			const ok = await pay(f.admin, folioId, key, tooMuch);
			expect(ok).not.toHaveProperty('replayed');
			expect((await payments(folioId)).map((p) => p.amountCents)).toEqual([tooMuch]);
		});

		it("rejects 'abc' and '' as keys with VALIDATION", async () => {
			const { f, folioId } = await inHouse();
			expect(await code(pay(f.admin, folioId, 'abc'))).toBe('VALIDATION');
			expect(await code(pay(f.admin, folioId, ''))).toBe('VALIDATION');
			expect(await payments(folioId)).toHaveLength(0);
		});

		it('ignores the key on a command that is not idempotent', async () => {
			const f = await property();
			const input = { roomUnitId: f.types[0]!.units[0]!.id, status: 'DIRTY' as const };
			await executeCommand(SetRoomStatus, setRoomStatus, input, ctx(f.admin, randomUUID()));
			await executeCommand(SetRoomStatus, setRoomStatus, input, ctx(f.admin, 'abc'));
			expect(await keyRows(f)).toHaveLength(0);
		});
	});

	describe('scope and permissions', () => {
		it('another actor with the same key is independent', async () => {
			const { f, folioId } = await inHouse();
			const other = await addStaff(db, f, { role: 'ADMIN' });
			const key = randomUUID();
			const a = await pay(f.admin, folioId, key);
			const b = await pay(other, folioId, key);
			expect(b).not.toHaveProperty('replayed');
			expect(b.paymentId).not.toBe(a.paymentId);
			expect(await payments(folioId)).toHaveLength(2);
		});

		it('another property with the same key is independent', async () => {
			const [f, g] = [await property(), await property()];
			const key = randomUUID();
			const a = await book(f, key);
			const b = await book(g, key);
			expect(b).not.toHaveProperty('replayed');
			expect(b.reservationId).not.toBe(a.reservationId);
			expect(await reservations(g)).toHaveLength(1);
		});

		it('re-checks the permission before replaying', async () => {
			const { f, folioId } = await inHouse();
			const key = randomUUID();
			await pay(f.admin, folioId, key);
			expect(await code(pay({ ...f.admin, role: 'POS' }, folioId, key))).toBe('FORBIDDEN');
			expect(await payments(folioId)).toHaveLength(1);
		});
	});

	describe('retention and stored data', () => {
		it("deletes rows older than 24 h on that actor's next claim only", async () => {
			const { f, folioId } = await inHouse();
			const other = await addStaff(db, f, { role: 'ADMIN' });
			const [old, recent, theirs] = [randomUUID(), randomUUID(), randomUUID()];
			await pay(f.admin, folioId, old, 100);
			await pay(f.admin, folioId, recent, 101);
			await pay(other, folioId, theirs, 102);
			const age = (key: string, hours: number) =>
				db
					.update(idempotencyKey)
					.set({ createdAt: sql`now() - make_interval(hours => ${hours})` })
					.where(and(eq(idempotencyKey.propertyId, f.propertyId), eq(idempotencyKey.key, key)));
			await age(old, 25);
			await age(recent, 23);
			await age(theirs, 25);

			const next = randomUUID();
			await pay(f.admin, folioId, next, 103);
			expect((await keyRows(f)).map((r) => r.key).sort()).toEqual([recent, theirs, next].sort());
		});

		it('the stored reservation result holds no guest name, email or phone', async () => {
			const f = await property();
			const person = { firstName: 'Zebedee', lastName: 'Quillfeather', email: 'zq@private.test', phone: '+639171234567' };
			const ack = await executeCommand(CreateReservation, createFrontDeskReservation, { ...booking(f), guest: person }, ctx(f.admin, randomUUID()));
			const [row] = await keyRows(f);
			expect(row!.result).toEqual(ack);
			const stored = JSON.stringify(row);
			for (const value of Object.values(person)) expect(stored).not.toContain(value);
		});
	});

	describe('HTTP adapter', () => {
		it('passes the Idempotency-Key header: two requests, one payment', async () => {
			const { f, folioId } = await inHouse();
			const route = staffCommand(RecordPayment, recordPayment);
			const key = randomUUID();
			const call = async () => {
				const request = new Request('http://test/api/folio/payments', {
					method: 'POST',
					headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
					body: JSON.stringify(payment(folioId))
				});
				const res = await route({ request, locals: { actor: f.admin } } as unknown as RequestEvent);
				expect(res.status).toBe(200);
				return (await res.json()) as { ok: boolean; data: { paymentId: string; replayed?: true } };
			};
			const first = await call();
			const second = await call();

			expect(second.data).toEqual({ ...first.data, replayed: true });
			expect((await payments(folioId)).map((p) => p.id)).toEqual([first.data.paymentId]);
		});
	});
});
