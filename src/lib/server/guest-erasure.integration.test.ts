/** Guest erasure and retention (PR-22): irreversible, so every case also proves what must stay. Real Postgres. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from './db/client';
import {
	auditEvent,
	booking,
	folio,
	folioItem,
	folioItemTax,
	folioPayment,
	guest as guestTable,
	guestAccount,
	guestSession,
	guestToken,
	property,
	reservation,
	roomInventoryDaily
} from './db/schema';
import { executeCommand, executePublicCommand, executeQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { addStaff, makeProperty, NOW, openTestDb, TEST_DB_URL, TEST_PII_KEYRING, TODAY, type Fixture } from './testkit';
import type { Actor } from './cqrs/actor';
import type { GuestAccount } from './auth/guest-session';
import { runGuestRetention } from './maintenance/guest-retention';
import { addDays } from '$lib/shared/domain/dates';
import { EraseGuest } from '$lib/features/guests/erase-guest/contract';
import { eraseGuest } from '$lib/features/guests/erase-guest/handler.server';
import { GetErasePreview, type ErasePreviewView } from '$lib/features/guests/get-erase-preview/contract';
import { getErasePreview } from '$lib/features/guests/get-erase-preview/handler.server';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { CreateReservation } from '$lib/features/reservations/create-reservation/contract';
import { createFrontDeskReservation } from '$lib/features/reservations/create-reservation/handler.server';
import { CancelReservation } from '$lib/features/reservations/cancel-reservation/contract';
import { cancelReservationHandler } from '$lib/features/reservations/cancel-reservation/handler.server';
import { CheckIn } from '$lib/features/front-desk/check-in/contract';
import { makeCheckIn } from '$lib/features/front-desk/check-in/handler.server';
import { CheckOut } from '$lib/features/front-desk/check-out/contract';
import { checkOut } from '$lib/features/front-desk/check-out/handler.server';
import { PostCharge } from '$lib/features/folio/post-charge/contract';
import { postCharge } from '$lib/features/folio/post-charge/handler.server';
import { OpenSplitFolio } from '$lib/features/folio/open-split-folio/contract';
import { openSplitFolio } from '$lib/features/folio/open-split-folio/handler.server';
import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
import { updatePropertySettings } from '$lib/features/setup/update-property-settings/handler.server';

const checkInHandler = makeCheckIn(() => TEST_PII_KEYRING);

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

/** One night of Std: 100.00 + 10% tax. */
const NIGHT = 11000;
/** NOW minus 24 months. A stay that checks out on this day is still recent. */
const CUTOFF = '2028-03-01';
/** Check-in dates relative to the cutoff (stays are one night). */
const LONG_AGO = '2020-05-10';
const THREE_YEARS_AGO = '2027-02-10';
const RECENT = '2030-02-10';
const FUTURE = '2030-03-10';

const CHANGED = 'The matching records changed since the preview. Review the list and try again.';
const LIVE = 'This guest has a current or upcoming stay. Check out or cancel it first.';
const BALANCE = 'This guest has an open folio balance. Settle it first.';

const at = (date: string) => new Date(`${date}T12:00:00Z`);
const ctx = (f: Fixture, actor: Actor = f.admin, now = NOW) => ({ db, actor, now });

const failure = async (p: Promise<unknown>) => {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return e as DomainError;
};
const refusal = async (p: Promise<unknown>) => {
	const e = await failure(p);
	return [e.code, e.message];
};

/** A property whose fixture account is too young to be dormant, so only what a test creates is judged. */
async function hotel({ systemUser = true } = {}): Promise<Fixture> {
	const f = await makeProperty(db, [['Std', 10000, 10]], { mode: 'UPFRONT' });
	await db.update(guestAccount).set({ createdAt: NOW }).where(eq(guestAccount.id, f.account.accountId));
	if (systemUser) await addStaff(db, f, { role: 'ADMIN', isSystem: true, active: false });
	return f;
}

async function addAccount(f: Fixture, email: string, createdOn = LONG_AGO): Promise<GuestAccount> {
	const [row] = await db
		.insert(guestAccount)
		.values({ propertyId: f.propertyId, email, firstName: 'Acc', lastName: 'Holder', passwordHash: 'x', createdAt: at(createdOn) })
		.returning({ id: guestAccount.id });
	return { ...f.account, accountId: row!.id, email };
}

const addSession = (account: GuestAccount, expiresAt: Date) =>
	db.insert(guestSession).values({ id: randomUUID(), accountId: account.accountId, expiresAt });

interface Stay {
	reservationId: string;
	guestId: string;
	bookingId: string | null;
	confirmationCode: string;
}

const stayById = async (reservationId: string): Promise<Stay> => {
	const [r] = await db.select().from(reservation).where(eq(reservation.id, reservationId));
	return { reservationId, guestId: r!.guestId, bookingId: r!.bookingId, confirmationCode: r!.confirmationCode };
};

interface Who {
	email?: string;
	firstName?: string;
	lastName?: string;
}

interface StayOptions {
	/** Leave the stay CONFIRMED. By default it is cancelled, i.e. finished. */
	live?: boolean;
	notes?: string;
}

const cancel = (f: Fixture, reservationId: string, now: Date) =>
	executeCommand(CancelReservation, cancelReservationHandler, { reservationId }, ctx(f, f.admin, now));

/** A front-desk stay made on its check-in day. */
async function deskStay(f: Fixture, date: string, { email, firstName = 'Ana', lastName = 'Cruz' }: Who = {}, { live = false, notes }: StayOptions = {}): Promise<Stay> {
	const { reservationId } = await executeCommand(
		CreateReservation,
		createFrontDeskReservation,
		{ roomTypeId: f.types[0]!.id, checkIn: date, checkOut: addDays(date, 1), adults: 1, guest: { firstName, lastName, email, phone: '+63 900 111 2222' }, notes },
		ctx(f, f.admin, at(date))
	);
	if (!live) await cancel(f, reservationId, at(date));
	return stayById(reservationId);
}

const bookOnline = (f: Fixture, account: GuestAccount, date: string, { email, firstName = 'Ana', lastName = 'Cruz' }: Who = {}, extra: Record<string, unknown> = {}, now = at(date)) =>
	executePublicCommand(
		CreateBooking,
		createBooking,
		{
			property: f.slug,
			checkIn: date,
			checkOut: addDays(date, 1),
			rooms: [{ roomTypeId: f.types[0]!.id, adults: 1 }],
			guest: { firstName, lastName, email: email ?? account.email },
			expectedTotalCents: NIGHT,
			...extra
		},
		{ db, now, account }
	);

/** An online stay booked by `account`, contact email defaulting to the account's. */
async function onlineStay(f: Fixture, account: GuestAccount, date: string, who: Who = {}, { live = false, notes }: StayOptions = {}): Promise<Stay> {
	const ack = await bookOnline(f, account, date, who, {
		notes,
		billingName: 'Bill Payer',
		billingCompany: 'Acme Inc',
		billingAddress: '1 Billing Street',
		billingTaxId: 'TIN-123'
	});
	const [r] = await db.select({ id: reservation.id }).from(reservation).where(eq(reservation.confirmationCode, ack.rooms[0]!.confirmationCode));
	if (!live) await cancel(f, r!.id, at(date));
	return stayById(r!.id);
}

const openFolio = (f: Fixture, stay: Stay, balanceCents: number) =>
	db.insert(folio).values({ propertyId: f.propertyId, reservationId: stay.reservationId, label: 'Guest', payerName: 'Ana Cruz', balanceCents });

const guestsOf = (f: Fixture) => db.select().from(guestTable).where(eq(guestTable.propertyId, f.propertyId)).orderBy(asc(guestTable.id));
const accountsOf = (f: Fixture) => db.select().from(guestAccount).where(eq(guestAccount.propertyId, f.propertyId)).orderBy(asc(guestAccount.id));
const bookingsOf = (f: Fixture) => db.select().from(booking).where(eq(booking.propertyId, f.propertyId)).orderBy(asc(booking.id));
const reservationsOf = (f: Fixture) => db.select().from(reservation).where(eq(reservation.propertyId, f.propertyId)).orderBy(asc(reservation.id));
const foliosOf = (f: Fixture) => db.select().from(folio).where(eq(folio.propertyId, f.propertyId)).orderBy(asc(folio.id));
const auditsOf = (f: Fixture, command: string) =>
	db.select().from(auditEvent).where(and(eq(auditEvent.propertyId, f.propertyId), eq(auditEvent.command, command)));

const guestRow = async (id: string) => (await db.select().from(guestTable).where(eq(guestTable.id, id)))[0]!;
const bookingRow = async (id: string) => (await db.select().from(booking).where(eq(booking.id, id)))[0]!;
const reservationRow = async (id: string) => (await db.select().from(reservation).where(eq(reservation.id, id)))[0]!;
const accountExists = async (a: GuestAccount) => (await db.select().from(guestAccount).where(eq(guestAccount.id, a.accountId))).length === 1;

/** Every row erasure could touch, for "nothing changed". */
const snapshot = async (f: Fixture) => ({
	guests: await guestsOf(f),
	accounts: await accountsOf(f),
	bookings: await bookingsOf(f),
	reservations: await reservationsOf(f),
	folios: await foliosOf(f),
	audits: (await db.select({ id: auditEvent.id }).from(auditEvent).where(eq(auditEvent.propertyId, f.propertyId)).orderBy(asc(auditEvent.id))).length
});

const ledgerOf = async (f: Fixture) => {
	const ids = (await foliosOf(f)).map((x) => x.id);
	const items = await db.select().from(folioItem).where(inArray(folioItem.folioId, ids)).orderBy(asc(folioItem.id));
	return {
		items,
		taxes: await db.select().from(folioItemTax).where(inArray(folioItemTax.folioItemId, items.map((i) => i.id))).orderBy(asc(folioItemTax.id)),
		payments: await db.select().from(folioPayment).where(inArray(folioPayment.folioId, ids)).orderBy(asc(folioPayment.id))
	};
};

const ERASED_GUEST = {
	firstName: 'Anonymised',
	lastName: 'Guest',
	email: null,
	phone: null,
	idDocumentType: null,
	idDocumentNumber: null,
	idDocumentLast4: null
};
const ERASED_BOOKING = { billingName: null, billingCompany: null, billingAddress: null, billingTaxId: null, guestAccountId: null };

const preview = (f: Fixture, stay: Stay, actor: Actor = f.admin) =>
	executeQuery(GetErasePreview, getErasePreview, { reservationId: stay.reservationId }, ctx(f, actor));
const erase = (f: Fixture, stay: Stay, view: Pick<ErasePreviewView, 'guestIds' | 'accountIds'>, actor: Actor = f.admin) =>
	executeCommand(EraseGuest, eraseGuest, { reservationId: stay.reservationId, guestIds: view.guestIds, accountIds: view.accountIds }, ctx(f, actor));

const retain = (f: Fixture, apply: boolean) => runGuestRetention(db, { months: 24, propertySlug: f.slug, apply, now: NOW });
const counts = (f: Fixture, guests: number, accounts: number, blocked = 0) => [{ slug: f.slug, cutoff: CUTOFF, guests, blocked, accounts }];

/** Both the dry run and `--apply` report zeros and leave every row as it was. */
async function expectUntouched(f: Fixture) {
	const before = await snapshot(f);
	expect(await retain(f, false)).toEqual(counts(f, 0, 0));
	expect(await retain(f, true)).toEqual(counts(f, 0, 0));
	expect(await snapshot(f)).toEqual(before);
}

/** Backends waiting, directly, on a lock held by `pid`. */
async function blockedBy(pid: number): Promise<number> {
	for (let i = 0; i < 200; i++) {
		const rows = await db.execute<{ pid: number }>(sql`select pid from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`);
		if (rows[0]) return rows[0].pid;
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	throw new Error(`nothing is waiting on backend ${pid}`);
}

/**
 * Forces an order between two competing writers: `first` runs until it waits on the row `lockRow`
 * holds (so it already holds its earlier locks), then `second` starts and queues behind `first`.
 */
async function ordered<A, B>(lockRow: ReturnType<typeof sql>, first: () => Promise<A>, second: () => Promise<B>) {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	let holding!: (pid: number) => void;
	const held = new Promise<number>((resolve) => (holding = resolve));
	const blocker = db.transaction(async (tx) => {
		await tx.execute(lockRow);
		const [me] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
		holding(me!.pid);
		await gate;
	});
	const pid = await held;
	const running: Promise<unknown>[] = [];
	try {
		const a = first();
		running.push(a);
		a.catch(() => {});
		const firstPid = await blockedBy(pid);
		const b = second();
		running.push(b);
		b.catch(() => {});
		await blockedBy(firstPid);
		release();
		return await Promise.allSettled([a, b] as const);
	} finally {
		release();
		await blocker;
		await Promise.allSettled(running);
	}
}

const reservationLock = (stay: Stay) => sql`select id from reservation where id = ${stay.reservationId} for update`;
const inventoryLock = (f: Fixture, date: string) =>
	sql`select id from ${roomInventoryDaily} where ${roomInventoryDaily.roomTypeId} = ${f.types[0]!.id} and ${roomInventoryDaily.date} = ${date} for update`;

describe.skipIf(!TEST_DB_URL)('guest erasure (integration)', () => {
	describe('manual erase', () => {
		it('erases a checked-out guest and keeps the ledger, the totals and the invoiced payer', async () => {
			const f = await hotel();
			const bystander = await deskStay(f, LONG_AGO, { email: 'bystander@example.com' }, { notes: 'keep me' });
			const { reservationId } = await executeCommand(
				CreateReservation,
				createFrontDeskReservation,
				{ roomTypeId: f.types[0]!.id, checkIn: TODAY, checkOut: addDays(TODAY, 1), adults: 1, guest: { firstName: 'Ana', lastName: 'Cruz', email: 'ana@example.com', phone: '+63 900 111 2222' }, notes: 'Allergic to nuts' },
				ctx(f)
			);
			await executeCommand(CheckIn, checkInHandler, { reservationId, roomUnitId: f.types[0]!.units[0]!.id, idDocumentType: 'Passport', idDocumentNumber: 'P1234567' }, ctx(f));
			const stay = await stayById(reservationId);
			const [primary] = await db.select().from(folio).where(eq(folio.reservationId, reservationId));
			await executeCommand(PostCharge, postCharge, { folioId: primary!.id, line: { kind: 'custom', category: 'MINIBAR', description: 'Beer', unitPriceCents: 700, taxable: true } }, ctx(f));
			const { folioId: emptyFolio } = await executeCommand(OpenSplitFolio, openSplitFolio, { reservationId, label: 'Company', payerName: 'Ana Cruz' }, ctx(f));
			const billing = { companyName: 'Acme Inc', taxId: 'TIN-123', billingAddress: '1 Billing Street' };
			await db.update(folio).set(billing).where(eq(folio.reservationId, reservationId));
			await executeCommand(CheckOut, checkOut, { reservationId, settleWith: { method: 'CASH' } }, ctx(f, f.admin, at(addDays(TODAY, 1))));

			expect(await guestRow(stay.guestId)).toMatchObject({ idDocumentType: 'Passport', idDocumentLast4: '4567' });
			const foliosBefore = await foliosOf(f);
			const ledgerBefore = await ledgerOf(f);
			const bystanderBefore = [await guestRow(bystander.guestId), await reservationRow(bystander.reservationId)];
			expect(ledgerBefore.items.map((i) => i.totalCents).sort((a, b) => a - b)).toEqual([770, NIGHT]);
			expect(ledgerBefore.payments.map((p) => p.amountCents)).toEqual([NIGHT + 770]);
			expect(foliosBefore.find((x) => x.id === primary!.id)!.invoiceNumber).not.toBeNull();
			expect(foliosBefore.find((x) => x.id === emptyFolio)!.invoiceNumber).toBeNull();

			const view = await preview(f, stay);
			expect(view).toMatchObject({ guestIds: [stay.guestId], accountIds: [], blocked: null, keptAccount: false, otherAccountStays: [] });
			expect(await erase(f, stay, view)).toEqual({ reservationId, guests: 1, accounts: 0 });

			expect(await guestRow(stay.guestId)).toMatchObject(ERASED_GUEST);
			expect((await reservationRow(reservationId)).notes).toBeNull();
			expect(await ledgerOf(f)).toEqual(ledgerBefore);
			const after = await foliosOf(f);
			expect(after.find((x) => x.id === primary!.id)).toEqual(foliosBefore.find((x) => x.id === primary!.id));
			expect(after.find((x) => x.id === primary!.id)).toMatchObject({ payerName: 'Ana Cruz', ...billing, totalChargesCents: NIGHT + 770, totalPaymentsCents: NIGHT + 770, balanceCents: 0 });
			expect(after.find((x) => x.id === emptyFolio)).toEqual({
				...foliosBefore.find((x) => x.id === emptyFolio),
				payerName: 'Anonymised Guest',
				companyName: null,
				taxId: null,
				billingAddress: null
			});
			expect([await guestRow(bystander.guestId), await reservationRow(bystander.reservationId)]).toEqual(bystanderBefore);
		});

		it('erases every stay under the email plus the online account, sessions and tokens', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'ana@example.com');
			await addSession(account, at('2031-01-01'));
			await db.insert(guestToken).values({ id: randomUUID(), accountId: account.accountId, purpose: 'RESET', expiresAt: at('2031-01-01') });
			const online = await onlineStay(f, account, LONG_AGO, {}, { notes: 'late arrival' });
			const desk = await deskStay(f, RECENT, { email: 'ANA@Example.com', firstName: 'Bea', lastName: 'Santos' }, { notes: 'quiet room' });
			const otherAccount = await addAccount(f, 'zed@example.com');
			const other = await onlineStay(f, otherAccount, LONG_AGO, {}, { notes: 'unrelated' });
			const unrelated = async () => [await guestRow(other.guestId), await bookingRow(other.bookingId!), await reservationRow(other.reservationId)];
			const unrelatedBefore = await unrelated();

			const view = await preview(f, desk);
			expect(view).toEqual({
				guestIds: [online.guestId, desk.guestId].sort(),
				accountIds: [account.accountId],
				stays: [
					{ guestId: online.guestId, guestName: 'Cruz, Ana', confirmationCode: online.confirmationCode, checkIn: LONG_AGO, checkOut: addDays(LONG_AGO, 1), status: 'CANCELLED' },
					{ guestId: desk.guestId, guestName: 'Santos, Bea', confirmationCode: desk.confirmationCode, checkIn: RECENT, checkOut: addDays(RECENT, 1), status: 'CANCELLED' }
				],
				otherAccountStays: [],
				keptAccount: false,
				blocked: null
			});
			expect(await erase(f, desk, view)).toEqual({ reservationId: desk.reservationId, guests: 2, accounts: 1 });

			for (const s of [online, desk]) {
				expect(await guestRow(s.guestId)).toMatchObject(ERASED_GUEST);
				expect((await reservationRow(s.reservationId)).notes).toBeNull();
			}
			expect(await bookingRow(online.bookingId!)).toMatchObject(ERASED_BOOKING);
			expect(await accountExists(account)).toBe(false);
			expect(await db.select().from(guestSession).where(eq(guestSession.accountId, account.accountId))).toEqual([]);
			expect(await db.select().from(guestToken).where(eq(guestToken.accountId, account.accountId))).toEqual([]);
			expect(await accountExists(otherAccount)).toBe(true);
			expect(await unrelated()).toEqual(unrelatedBefore);
		});

		it('refuses when the reviewed ids no longer match, changing nothing', async () => {
			const f = await hotel();
			const stay = await deskStay(f, LONG_AGO, { email: 'ana@example.com' });
			const stranger = await deskStay(f, LONG_AGO, { email: 'stranger@example.com' });
			const view = await preview(f, stay);

			let before = await snapshot(f);
			expect(await refusal(erase(f, stay, { guestIds: [stay.guestId, stranger.guestId], accountIds: [] }))).toEqual(['CONFLICT', CHANGED]);
			expect(await refusal(erase(f, stay, { guestIds: [stranger.guestId], accountIds: [] }))).toEqual(['CONFLICT', CHANGED]);
			expect(await refusal(erase(f, stay, { guestIds: [stay.guestId], accountIds: [f.account.accountId] }))).toEqual(['CONFLICT', CHANGED]);
			expect(await snapshot(f)).toEqual(before);

			await deskStay(f, RECENT, { email: 'ana@example.com' });
			before = await snapshot(f);
			expect(await refusal(erase(f, stay, view))).toEqual(['CONFLICT', CHANGED]);
			expect(await snapshot(f)).toEqual(before);
		});

		it('refuses when an account is registered under the email after the preview', async () => {
			const f = await hotel();
			const stay = await deskStay(f, LONG_AGO, { email: 'ana@example.com' });
			const view = await preview(f, stay);
			await addAccount(f, 'ana@example.com');
			const before = await snapshot(f);
			expect(await refusal(erase(f, stay, view))).toEqual(['CONFLICT', CHANGED]);
			expect(await snapshot(f)).toEqual(before);
		});

		it("refuses when an existing account's email changes to the guest's after the preview", async () => {
			const f = await hotel();
			const account = await addAccount(f, 'other@example.com');
			const stay = await deskStay(f, LONG_AGO, { email: 'ana@example.com' });
			const view = await preview(f, stay);
			expect(view.accountIds).toEqual([]);
			await db.update(guestAccount).set({ email: 'ana@example.com' }).where(eq(guestAccount.id, account.accountId));
			const before = await snapshot(f);
			expect(await refusal(erase(f, stay, view))).toEqual(['CONFLICT', CHANGED]);
			expect(await snapshot(f)).toEqual(before);
		});

		it('only unlinks the stays the account booked for another email, listing them without a name', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'ana@example.com');
			const own = await onlineStay(f, account, LONG_AGO);
			const friend = await onlineStay(f, account, RECENT, { email: 'friend@example.com', firstName: 'Fred', lastName: 'Friend' }, { notes: 'friend note' });
			const friendBefore = { guest: await guestRow(friend.guestId), booking: await bookingRow(friend.bookingId!), reservation: await reservationRow(friend.reservationId) };

			const view = await preview(f, own);
			expect(view.guestIds).toEqual([own.guestId]);
			expect(view.otherAccountStays).toEqual([
				{ confirmationCode: friend.confirmationCode, checkIn: RECENT, checkOut: addDays(RECENT, 1), status: 'CANCELLED' }
			]);
			expect(JSON.stringify(view)).not.toMatch(/Fred|Friend|friend@/);
			expect(await erase(f, own, view)).toEqual({ reservationId: own.reservationId, guests: 1, accounts: 1 });

			expect(await accountExists(account)).toBe(false);
			expect(await guestRow(friend.guestId)).toEqual(friendBefore.guest);
			expect(await bookingRow(friend.bookingId!)).toEqual({ ...friendBefore.booking, guestAccountId: null });
			expect(await reservationRow(friend.reservationId)).toEqual(friendBefore.reservation);
		});

		it('is blocked by a live stay the account booked for someone else', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'ana@example.com');
			const own = await onlineStay(f, account, LONG_AGO);
			await onlineStay(f, account, FUTURE, { email: 'friend@example.com' }, { live: true });
			const view = await preview(f, own);
			expect(view.blocked).toBe('LIVE_STAY');
			const before = await snapshot(f);
			expect(await refusal(erase(f, own, view))).toEqual(['CONFLICT', LIVE]);
			expect(await snapshot(f)).toEqual(before);
		});

		it('keeps an account under another email that booked the stay, and unlinks only that booking', async () => {
			const f = await hotel();
			const booker = await addAccount(f, 'booker@example.com');
			const erased = await onlineStay(f, booker, LONG_AGO, { email: 'ana@example.com' });
			const ownBooking = await onlineStay(f, booker, RECENT);
			const ownBefore = [await guestRow(ownBooking.guestId), await bookingRow(ownBooking.bookingId!)];
			const [accountBefore] = await db.select().from(guestAccount).where(eq(guestAccount.id, booker.accountId));

			const view = await preview(f, erased);
			expect(view).toMatchObject({ guestIds: [erased.guestId], accountIds: [], keptAccount: true, otherAccountStays: [], blocked: null });
			expect(await erase(f, erased, view)).toEqual({ reservationId: erased.reservationId, guests: 1, accounts: 0 });

			expect(await guestRow(erased.guestId)).toMatchObject(ERASED_GUEST);
			expect(await bookingRow(erased.bookingId!)).toMatchObject(ERASED_BOOKING);
			expect((await db.select().from(guestAccount).where(eq(guestAccount.id, booker.accountId)))[0]).toEqual(accountBefore);
			expect([await guestRow(ownBooking.guestId), await bookingRow(ownBooking.bookingId!)]).toEqual(ownBefore);
		});

		it('refuses CONFIRMED, PENDING and CHECKED_IN stays and open balances, changing nothing', async () => {
			const f = await hotel();
			await executeCommand(
				UpdatePropertySettings,
				updatePropertySettings,
				{ name: 'Hotel', address: '', currency: 'USD', timezone: 'UTC', roomPostingMode: 'UPFRONT', paymentEmail: 'pay@hotel.test', bankTransferDetails: 'Acme 0099' },
				ctx(f)
			);
			const confirmed = await deskStay(f, FUTURE, { email: 'confirmed@example.com' }, { live: true });
			const pendingAck = await bookOnline(f, f.account, FUTURE, { email: 'pending@example.com' }, { paymentChoice: 'BANK_TRANSFER', transferChannel: 'BANK' }, NOW);
			const [p] = await db.select().from(reservation).where(eq(reservation.confirmationCode, pendingAck.rooms[0]!.confirmationCode));
			const pending = await stayById(p!.id);
			const inHouse = await deskStay(f, TODAY, { email: 'inhouse@example.com' }, { live: true });
			await executeCommand(CheckIn, checkInHandler, { reservationId: inHouse.reservationId, roomUnitId: f.types[0]!.units[0]!.id, idDocumentType: 'Passport', idDocumentNumber: 'P7654321' }, ctx(f));
			const owes = await deskStay(f, LONG_AGO, { email: 'owes@example.com' });
			await openFolio(f, owes, 500);
			const credit = await deskStay(f, LONG_AGO, { email: 'credit@example.com' });
			await openFolio(f, credit, -500);
			expect((await reservationRow(confirmed.reservationId)).status).toBe('CONFIRMED');
			expect((await reservationRow(pending.reservationId)).status).toBe('PENDING');
			expect((await reservationRow(inHouse.reservationId)).status).toBe('CHECKED_IN');

			const before = await snapshot(f);
			const cases = [
				[confirmed, 'LIVE_STAY', LIVE],
				[pending, 'LIVE_STAY', LIVE],
				[inHouse, 'LIVE_STAY', LIVE],
				[owes, 'OPEN_BALANCE', BALANCE],
				[credit, 'OPEN_BALANCE', BALANCE]
			] as const;
			for (const [stay, blocked, message] of cases) {
				const view = await preview(f, stay);
				expect(view.blocked).toBe(blocked);
				expect(await refusal(erase(f, stay, view))).toEqual(['CONFLICT', message]);
			}
			expect(await snapshot(f)).toEqual(before);
		});

		it('audits the erasure once without names or emails, and a repeat changes nothing', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'secret.person@example.com');
			const stay = await onlineStay(f, account, LONG_AGO, { firstName: 'Zyxwv', lastName: 'Qponm' });
			const view = await preview(f, stay);
			await erase(f, stay, view);

			const rows = await auditsOf(f, 'guests.erase');
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({ actorUserId: f.admin.userId, entityType: 'reservation', entityId: stay.reservationId, reservationId: stay.reservationId });
			expect(rows[0]!.result).toEqual({ reservationId: stay.reservationId, guests: 1, accounts: 1 });
			expect(JSON.stringify(rows[0])).not.toMatch(/secret\.person|Zyxwv|Qponm|@/);

			const again = await preview(f, stay);
			expect(again).toMatchObject({ guestIds: [stay.guestId], accountIds: [], blocked: null });
			const before = await snapshot(f);
			expect(await erase(f, stay, again)).toEqual({ reservationId: stay.reservationId, guests: 0, accounts: 0 });
			expect(await snapshot(f)).toEqual({ ...before, audits: before.audits + 1 });
		});

		it('is scoped to the property and refused to the front desk', async () => {
			const f = await hotel();
			const g = await hotel();
			const mine = await addAccount(f, 'ana@example.com');
			const theirs = await addAccount(g, 'ana@example.com');
			const stay = await onlineStay(f, mine, LONG_AGO);
			const foreign = await onlineStay(g, theirs, LONG_AGO);
			const beforeF = await snapshot(f);
			const beforeG = await snapshot(g);

			const view = await preview(f, stay);
			expect(view.guestIds).toEqual([stay.guestId]);
			expect(view.accountIds).toEqual([mine.accountId]);

			const desk = { ...f.admin, role: 'FRONT_DESK' as const };
			expect((await failure(preview(f, stay, desk))).code).toBe('FORBIDDEN');
			expect((await failure(erase(f, stay, view, desk))).code).toBe('FORBIDDEN');
			expect((await failure(preview(f, foreign))).code).toBe('NOT_FOUND');
			expect((await failure(erase(f, foreign, { guestIds: [foreign.guestId], accountIds: [theirs.accountId] }))).code).toBe('NOT_FOUND');
			expect(await refusal(erase(f, stay, { guestIds: [foreign.guestId], accountIds: view.accountIds }))).toEqual(['CONFLICT', CHANGED]);
			expect(await snapshot(f)).toEqual(beforeF);

			await erase(f, stay, view, { ...f.admin, role: 'MANAGER' });
			expect(await guestRow(stay.guestId)).toMatchObject(ERASED_GUEST);
			expect(await snapshot(g)).toEqual(beforeG);
		});
	});

	describe('manual erase racing an online booking by the same account', () => {
		async function setup() {
			const f = await hotel();
			const account = await addAccount(f, 'ana@example.com');
			const stay = await onlineStay(f, account, LONG_AGO);
			await deskStay(f, FUTURE); // creates the inventory row the race locks
			return { f, account, stay, view: await preview(f, stay) };
		}
		const book = (f: Fixture, account: GuestAccount) => bookOnline(f, account, FUTURE, { email: 'new@example.com' }, {}, NOW);

		it('erase first: the booking is UNAUTHENTICATED', async () => {
			const { f, account, stay, view } = await setup();
			const [erased, booked] = await ordered(reservationLock(stay), () => erase(f, stay, view), () => book(f, account));
			expect(erased).toMatchObject({ status: 'fulfilled', value: { guests: 1, accounts: 1 } });
			expect(booked).toMatchObject({ status: 'rejected', reason: { code: 'UNAUTHENTICATED' } });
			expect(await accountExists(account)).toBe(false);
			expect((await bookingsOf(f)).map((b) => b.id)).toEqual([stay.bookingId]);
		});

		it('booking first: the erase is a CONFLICT and nothing is erased', async () => {
			const { f, account, stay, view } = await setup();
			const guestBefore = await guestRow(stay.guestId);
			const [booked, erased] = await ordered(inventoryLock(f, FUTURE), () => book(f, account), () => erase(f, stay, view));
			expect(booked).toMatchObject({ status: 'fulfilled', value: { totalCents: NIGHT } });
			expect(erased).toMatchObject({ status: 'rejected', reason: { code: 'CONFLICT', message: LIVE } });
			expect(await accountExists(account)).toBe(true);
			expect(await guestRow(stay.guestId)).toEqual(guestBefore);
			expect((await bookingsOf(f)).filter((b) => b.guestAccountId === account.accountId)).toHaveLength(2);
		});

		it('unforced: only the two allowed outcomes occur', async () => {
			for (let i = 0; i < 6; i++) {
				const { f, account, stay, view } = await setup();
				const [erased, booked] = await Promise.allSettled([erase(f, stay, view), book(f, account)]);
				if (erased.status === 'fulfilled') {
					expect(booked).toMatchObject({ status: 'rejected', reason: { code: 'UNAUTHENTICATED' } });
					expect(await accountExists(account)).toBe(false);
				} else {
					expect(erased.reason).toMatchObject({ code: 'CONFLICT' });
					expect(booked.status).toBe('fulfilled');
					expect(await accountExists(account)).toBe(true);
					expect((await guestRow(stay.guestId)).email).toBe('ana@example.com');
				}
			}
		});
	});

	describe('retention', () => {
		it('anonymises only what is older than the cutoff, skips open balances and deletes dormant accounts', async () => {
			const f = await hotel();
			const old = await deskStay(f, addDays(CUTOFF, -2), { email: 'old@example.com' }, { notes: 'old note' });
			const onCutoff = await deskStay(f, addDays(CUTOFF, -1), { email: 'boundary@example.com' }, { notes: 'boundary note' });
			const owes = await deskStay(f, LONG_AGO, { email: 'owes@example.com' }, { notes: 'owes note' });
			await openFolio(f, owes, 500);
			const stale = await deskStay(f, LONG_AGO, { email: 'stale@example.com' }, { live: true });
			const dormant = await addAccount(f, 'dormant@example.com');
			const young = await addAccount(f, 'young@example.com', RECENT);

			const before = await snapshot(f);
			expect(await retain(f, false)).toEqual(counts(f, 1, 1, 1));
			expect(await snapshot(f)).toEqual(before);

			expect(await retain(f, true)).toEqual(counts(f, 1, 1, 1));
			expect(await guestRow(old.guestId)).toMatchObject(ERASED_GUEST);
			expect((await reservationRow(old.reservationId)).notes).toBeNull();
			expect(await accountExists(dormant)).toBe(false);
			expect(await accountExists(young)).toBe(true);
			expect(await accountExists(f.account)).toBe(true);
			const after = await snapshot(f);
			const kept = [onCutoff.guestId, owes.guestId, stale.guestId];
			expect(after.guests.filter((g) => kept.includes(g.id))).toEqual(before.guests.filter((g) => kept.includes(g.id)));
			expect(after.reservations.filter((r) => r.id !== old.reservationId)).toEqual(before.reservations.filter((r) => r.id !== old.reservationId));
			expect(after.folios).toEqual(before.folios);

			const rows = await auditsOf(f, 'guests.retention');
			expect(rows).toHaveLength(1);
			expect(rows[0]!.input).toEqual({ months: 24, cutoff: CUTOFF });
			expect(rows[0]!.result).toEqual({ guests: 1, blocked: 1, accounts: 1 });
			expect(rows[0]!.actorUserId).not.toBeNull();
			expect(rows[0]!.actorUserId).not.toBe(f.admin.userId);

			expect(await retain(f, true)).toEqual(counts(f, 0, 0, 1));
			expect(await snapshot(f)).toEqual(after);
		});

		it('writes one audit row in each property it changes and leaves other properties alone', async () => {
			const f = await hotel();
			const g = await hotel();
			const inF = await deskStay(f, LONG_AGO, { email: 'same@example.com' });
			const inG = await deskStay(g, LONG_AGO, { email: 'same@example.com' });
			const beforeG = await snapshot(g);
			await retain(f, true);
			expect(await snapshot(g)).toEqual(beforeG);
			expect(await retain(g, true)).toEqual(counts(g, 1, 0));
			expect(await guestRow(inF.guestId)).toMatchObject(ERASED_GUEST);
			expect(await guestRow(inG.guestId)).toMatchObject(ERASED_GUEST);
			expect(await auditsOf(f, 'guests.retention')).toHaveLength(1);
			expect(await auditsOf(g, 'guests.retention')).toHaveLength(1);
		});

		it('keeps an old stay when the same email has a recent one, and the account keeps both bookings', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'ana@example.com');
			const old = await onlineStay(f, account, THREE_YEARS_AGO);
			const recent = await onlineStay(f, account, RECENT);
			await expectUntouched(f);
			expect((await bookingRow(old.bookingId!)).guestAccountId).toBe(account.accountId);
			expect((await bookingRow(recent.bookingId!)).guestAccountId).toBe(account.accountId);
		});

		it('keeps an old stay under x@ when account x@ booked recently with another contact email', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'x@example.com');
			await deskStay(f, LONG_AGO, { email: 'x@example.com' });
			await onlineStay(f, account, RECENT, { email: 'y@example.com' });
			await expectUntouched(f);
		});

		it('keeps a guest account x@ booked long ago when x@ has a recent stay', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'x@example.com');
			await onlineStay(f, account, LONG_AGO, { email: 'z@example.com' });
			await deskStay(f, RECENT, { email: 'x@example.com' });
			await expectUntouched(f);
			expect(await accountExists(account)).toBe(true);
		});

		it('keeps a guest sharing an account with a recent stay, and judges unlinked guests on their own rows', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'x@example.com');
			const shared = await onlineStay(f, account, LONG_AGO, { email: 'first@example.com' });
			const recent = await onlineStay(f, account, RECENT, { email: 'second@example.com' });
			const loneOld = await deskStay(f, LONG_AGO);
			const loneRecent = await deskStay(f, RECENT);
			const keptIds = [shared.guestId, recent.guestId, loneRecent.guestId];
			const before = await snapshot(f);

			expect(await retain(f, true)).toEqual(counts(f, 1, 0));
			expect(await guestRow(loneOld.guestId)).toMatchObject(ERASED_GUEST);
			const after = await snapshot(f);
			expect(after.guests.filter((g) => keptIds.includes(g.id))).toEqual(before.guests.filter((g) => keptIds.includes(g.id)));
			expect(after.accounts).toEqual(before.accounts);
			expect(after.bookings).toEqual(before.bookings);
		});

		it('keeps account x@ when the guest it booked long ago returned at the front desk', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'x@example.com');
			const online = await onlineStay(f, account, LONG_AGO, { email: 'z@example.com' });
			await deskStay(f, RECENT, { email: 'z@example.com' });
			await expectUntouched(f);
			expect(await accountExists(account)).toBe(true);
			expect((await bookingRow(online.bookingId!)).guestAccountId).toBe(account.accountId);
		});

		it('follows a chain of email, booking and email links to a recent stay', async () => {
			const f = await hotel();
			const account = await addAccount(f, 'x@example.com');
			await deskStay(f, LONG_AGO, { email: 'z@example.com' });
			await onlineStay(f, account, LONG_AGO, { email: 'z@example.com' });
			await deskStay(f, RECENT, { email: 'x@example.com' });
			await expectUntouched(f);
		});

		it('keeps a dormant account with an unexpired session and deletes one whose session expired', async () => {
			const f = await hotel();
			const signedIn = await addAccount(f, 'signed-in@example.com');
			const expired = await addAccount(f, 'expired@example.com');
			await addSession(signedIn, new Date(NOW.getTime() + 60_000));
			await addSession(expired, NOW);
			expect(await retain(f, false)).toEqual(counts(f, 0, 1));
			expect(await retain(f, true)).toEqual(counts(f, 0, 1));
			expect(await accountExists(signedIn)).toBe(true);
			expect(await accountExists(expired)).toBe(false);
			expect(await db.select().from(guestSession).where(eq(guestSession.accountId, signedIn.accountId))).toHaveLength(1);
		});

		it('writes nothing in a property without a system user and reports no row for it', async () => {
			const f = await hotel({ systemUser: false });
			await deskStay(f, LONG_AGO, { email: 'old@example.com' });
			await addAccount(f, 'dormant@example.com');
			const before = await snapshot(f);
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const skipped = [`[${f.slug}] no system user to audit under, skipped`];
			try {
				expect(await retain(f, false)).toEqual([]);
				expect(await retain(f, true)).toEqual([]);
				expect(warn.mock.calls).toEqual([skipped, skipped]);
			} finally {
				warn.mockRestore();
			}
			expect(await snapshot(f)).toEqual(before);
		});

		it('without a property filter, skips a property with no system user and still processes the next one', async () => {
			// Slugs sort in this order. A 600-month cutoff (1980) leaves every other test's rows alone.
			const named = async (prefix: string, systemUser: boolean) => {
				const f = await hotel({ systemUser });
				const slug = `${prefix}-${randomUUID().slice(0, 12)}`;
				await db.update(property).set({ slug }).where(eq(property.id, f.propertyId));
				return { ...f, slug };
			};
			const skipped = await named('r0', false);
			const processed = await named('r1', true);
			await deskStay(skipped, '1975-05-10', { email: 'old@example.com' });
			await addAccount(skipped, 'dormant@example.com', '1975-05-10');
			const stay = await deskStay(processed, '1975-05-10', { email: 'old@example.com' });
			const dormant = await addAccount(processed, 'dormant@example.com', '1975-05-10');
			const before = await snapshot(skipped);

			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const results = await runGuestRetention(db, { months: 600, apply: true, now: NOW });
				expect(results.filter((r) => [skipped.slug, processed.slug].includes(r.slug))).toEqual([
					{ slug: processed.slug, cutoff: '1980-03-01', guests: 1, blocked: 0, accounts: 1 }
				]);
				expect(warn.mock.calls).toContainEqual([`[${skipped.slug}] no system user to audit under, skipped`]);
			} finally {
				warn.mockRestore();
			}

			expect(await snapshot(skipped)).toEqual(before);
			expect(await guestRow(stay.guestId)).toMatchObject(ERASED_GUEST);
			expect(await accountExists(dormant)).toBe(false);
		}, 120_000);

		describe('racing an online booking by a dormant account', () => {
			async function setup() {
				const f = await hotel();
				const account = await addAccount(f, 'ana@example.com');
				const old = await onlineStay(f, account, LONG_AGO);
				await deskStay(f, FUTURE, { email: 'other@example.com' }); // creates the inventory row the race locks
				return { f, account, old };
			}
			const book = (f: Fixture, account: GuestAccount) => bookOnline(f, account, FUTURE, {}, {}, NOW);

			it('retention first: the account is deleted and the booking is UNAUTHENTICATED', async () => {
				const { f, account, old } = await setup();
				const [retained, booked] = await ordered(reservationLock(old), () => retain(f, true), () => book(f, account));
				expect(retained).toEqual({ status: 'fulfilled', value: counts(f, 1, 1) });
				expect(booked).toMatchObject({ status: 'rejected', reason: { code: 'UNAUTHENTICATED' } });
				expect(await accountExists(account)).toBe(false);
				expect(await guestRow(old.guestId)).toMatchObject(ERASED_GUEST);
			});

			it('booking first: the booking succeeds and the account and old guest are kept', async () => {
				const { f, account, old } = await setup();
				const guestBefore = await guestRow(old.guestId);
				const [booked, retained] = await ordered(inventoryLock(f, FUTURE), () => book(f, account), () => retain(f, true));
				expect(booked).toMatchObject({ status: 'fulfilled', value: { totalCents: NIGHT } });
				expect(retained).toEqual({ status: 'fulfilled', value: counts(f, 0, 0) });
				expect(await accountExists(account)).toBe(true);
				expect(await guestRow(old.guestId)).toEqual(guestBefore);
				expect((await bookingRow(old.bookingId!)).guestAccountId).toBe(account.accountId);
				expect(await auditsOf(f, 'guests.retention')).toEqual([]);
			});
		});
	});
});
