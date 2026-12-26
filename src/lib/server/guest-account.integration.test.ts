/**
 * Guest accounts and the signed-in booking gate, against a real Postgres. Mail is a capturing Mailer.
 * Account flows use the real clock: session cleanup deletes globally, so a future `now` would hit other suites.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { DB } from './db/client';
import { auditEvent, booking, guest as guestTable, guestAccount, guestSession, guestToken, reservation } from './db/schema';
import { executeCommand, executePublicCommand, executePublicQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { changePassword, loginGuest, registerGuest, requestPasswordReset, resetPassword, sendVerification, updateProfile, verifyEmail } from './auth/guest-account';
import { createGuestSession, resolveGuestSession, revokeGuestSession, type GuestAccount } from './auth/guest-session';
import { verifyPassword } from './auth/password';
import { createSession, hashToken, resolveSession } from './auth/session';
import type { GuestMail } from './mail';
import { guest, makeProperty, NOW, openTestDb, TEST_DB_URL, type Fixture } from './testkit';
import { HoldRooms } from '$lib/features/booking-engine/hold-rooms/contract';
import { holdRooms } from '$lib/features/booking-engine/hold-rooms/handler.server';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { GetMyBookings } from '$lib/features/booking-engine/get-my-bookings/contract';
import { getMyBookings } from '$lib/features/booking-engine/get-my-bookings/handler.server';
import { CreateReservation } from '$lib/features/reservations/create-reservation/contract';
import { createFrontDeskReservation } from '$lib/features/reservations/create-reservation/handler.server';

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const IN = '2030-03-10';
const OUT = '2030-03-11';
const PASSWORD = 'correct-horse-9';
const NEW_PASSWORD = 'battery-staple-7';
const APP_URL = 'https://stay.example.test/pms';
const HOUR = 60 * 60 * 1000;
const later = (ms: number) => new Date(Date.now() + ms);

const one = () => makeProperty(db, [['Std', 10000, 5]]);
const newEmail = () => `g-${randomUUID().slice(0, 12)}@example.test`;

function outbox() {
	const sent: { to: string; subject: string; text: string }[] = [];
	const mail: GuestMail = { appUrl: APP_URL, send: async (m) => void sent.push(m) };
	/** Token of the i-th message (default: latest). */
	const token = (i = sent.length - 1) => sent[i]!.text.match(/#t=([A-Za-z0-9_-]+)/)![1]!;
	return { mail, sent, token };
}

async function register(f: Fixture, email = newEmail(), name = 'Ana') {
	const r = await registerGuest(db, { property: f.slug, firstName: name, lastName: 'Cruz', email, password: PASSWORD });
	const account = (await resolveGuestSession(db, r.token))!;
	return { ...r, email: account.email, account };
}

async function failure(p: Promise<unknown>): Promise<DomainError> {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return e as DomainError;
}
const codes = (rs: PromiseSettledResult<unknown>[]) =>
	rs.map((r) => (r.status === 'fulfilled' ? 'OK' : r.reason instanceof DomainError ? r.reason.code : String(r.reason))).sort();

const accountRow = async (id: string) => (await db.select().from(guestAccount).where(eq(guestAccount.id, id)))[0]!;
const sessions = (accountId: string) => db.select().from(guestSession).where(eq(guestSession.accountId, accountId));
const tokens = (accountId: string) => db.select().from(guestToken).where(eq(guestToken.accountId, accountId));
const reset = (token: string, password = NEW_PASSWORD, now?: Date) => resetPassword(db, { token, password }, now);
const askReset = (f: Fixture, email: string, mail: GuestMail) => requestPasswordReset(db, { property: f.slug, email }, mail);
const login = (f: Fixture, email: string, password = PASSWORD) => loginGuest(db, { property: f.slug, email, password });

const book = (f: Fixture, account: GuestAccount | null | undefined, over: { holdId?: string } = {}) =>
	executePublicCommand(
		CreateBooking,
		createBooking,
		{ property: f.slug, checkIn: IN, checkOut: OUT, rooms: [{ roomTypeId: f.types[0]!.id, adults: 1 }], guest, expectedTotalCents: 11000, ...over },
		{ db, now: NOW, account }
	);
const hold = (f: Fixture, holdId: string) =>
	executePublicCommand(HoldRooms, holdRooms, { property: f.slug, holdId, checkIn: IN, checkOut: OUT, roomTypeIds: [f.types[0]!.id] }, { db, now: NOW });
const mine = (f: Fixture, account: GuestAccount | null) =>
	executePublicQuery(GetMyBookings, getMyBookings, { property: f.slug }, { db, now: NOW, account });
const bookingRows = (f: Fixture) => db.select().from(booking).where(eq(booking.propertyId, f.propertyId));

describe.skipIf(!TEST_DB_URL)('sign up and log in', () => {
	it('stores a scrypt hash, lower-cases the email and keeps only the hash of the session token', async () => {
		const f = await one();
		const email = newEmail();
		const r = await register(f, `  ${email.toUpperCase()} `);
		expect(r.account).toEqual({
			accountId: r.accountId,
			propertyId: f.propertyId,
			propertySlug: f.slug,
			firstName: 'Ana',
			lastName: 'Cruz',
			email,
			emailVerified: false
		});
		const row = await accountRow(r.accountId);
		expect(row.email).toBe(email);
		expect(row.passwordHash).not.toContain(PASSWORD);
		expect(row.passwordHash.startsWith('scrypt')).toBe(true);
		expect(await verifyPassword(PASSWORD, row.passwordHash)).toBe(true);
		expect((await sessions(r.accountId)).map((s) => s.id)).toEqual([hashToken(r.token)]);

		const second = await login(f, email.toUpperCase());
		expect((await resolveGuestSession(db, second.token))?.accountId).toBe(r.accountId);
		await revokeGuestSession(db, second.token);
		expect(await resolveGuestSession(db, second.token)).toBeNull();
		expect(await resolveGuestSession(db, r.token)).not.toBeNull();
	});

	it('refuses a short password and a duplicate email, also when racing', async () => {
		const f = await one();
		const email = newEmail();
		const input = { property: f.slug, firstName: 'Ana', lastName: 'Cruz', email, password: PASSWORD };
		expect((await failure(registerGuest(db, { ...input, password: '1234567' }))).code).toBe('VALIDATION');
		const rs = await Promise.allSettled([1, 2, 3, 4].map(() => registerGuest(db, input)));
		expect(codes(rs)).toEqual(['CONFLICT', 'CONFLICT', 'CONFLICT', 'OK']);
		expect((await failure(registerGuest(db, { ...input, email: email.toUpperCase() }))).code).toBe('CONFLICT');
		const rows = await db.select().from(guestAccount).where(eq(guestAccount.email, email));
		expect(rows).toHaveLength(1);
		expect(await sessions(rows[0]!.id)).toHaveLength(1);
	});

	it('answers a wrong password, an unknown email and another hotel identically', async () => {
		const a = await one();
		const b = await one();
		const r = await register(a);
		const errors = await Promise.all([
			failure(login(a, r.email, 'wrong-password')),
			failure(login(a, newEmail())),
			failure(login(b, r.email))
		]);
		for (const e of errors) expect([e.code, e.message]).toEqual(['VALIDATION', 'Invalid email or password.']);
		expect(await sessions(r.accountId)).toHaveLength(1);
	});

	it('never resolves a guest token as staff or a staff token as a guest, and drops expired sessions', async () => {
		const f = await one();
		const r = await register(f);
		const staff = await createSession(db, f.admin.userId);
		expect(await resolveSession(db, r.token)).toBeNull();
		expect(await resolveGuestSession(db, staff.token)).toBeNull();
		expect(await resolveSession(db, staff.token)).not.toBeNull();

		expect(await resolveGuestSession(db, r.token, later(7 * 24 * HOUR + 60_000))).toBeNull();
		const old = await createGuestSession(db, r.accountId, later(-8 * 24 * HOUR));
		expect(await resolveGuestSession(db, old)).toBeNull();
		expect(await resolveGuestSession(db, undefined)).toBeNull();
		expect(await resolveGuestSession(db, 'x'.repeat(129))).toBeNull();
	});
});

describe.skipIf(!TEST_DB_URL)('email confirmation', () => {
	it('mails an APP_URL link without guest text, stores only the hash and verifies once', async () => {
		const f = await one();
		const r = await register(f, newEmail(), 'Zyxwvut');
		const box = outbox();
		await sendVerification(db, r.accountId, box.mail);
		expect(box.sent).toHaveLength(1);
		const m = box.sent[0]!;
		expect(m.to).toBe(r.email);
		expect(m.text).toContain(`${APP_URL}/book/${f.slug}/account/verify#t=`);
		expect(m.text + m.subject).toContain(`Test ${f.slug}`);
		expect(m.text + m.subject).not.toMatch(/Zyxwvut|Cruz/);
		const token = box.token();
		expect((await tokens(r.accountId)).map((t) => [t.id, t.purpose])).toEqual([[hashToken(token), 'VERIFY']]);

		expect((await failure(reset(token))).message).toBe('This link is invalid or has expired'); // wrong purpose
		expect((await failure(verifyEmail(db, { token }, later(25 * HOUR)))).code).toBe('VALIDATION');
		expect((await accountRow(r.accountId)).emailVerifiedAt).toBeNull();

		await verifyEmail(db, { token }, later(23 * HOUR));
		expect((await accountRow(r.accountId)).emailVerifiedAt).toBeInstanceOf(Date);
		expect((await failure(verifyEmail(db, { token }))).code).toBe('VALIDATION');
		await sendVerification(db, r.accountId, box.mail);
		expect(box.sent).toHaveLength(1);
	});
});

describe.skipIf(!TEST_DB_URL)('password reset', () => {
	it('sends nothing for an unknown email or for another hotel', async () => {
		const a = await one();
		const b = await one();
		const r = await register(a);
		const box = outbox();
		await askReset(a, newEmail(), box.mail);
		await askReset(b, r.email, box.mail);
		expect(box.sent).toEqual([]);
		expect(await tokens(r.accountId)).toEqual([]);
	});

	it('changes the password, confirms the email and ends every session and token', async () => {
		const f = await one();
		const r = await register(f);
		const second = await login(f, r.email);
		const box = outbox();
		await sendVerification(db, r.accountId, box.mail);
		await askReset(f, r.email, box.mail);
		expect(box.sent[1]!.text).toContain(`${APP_URL}/book/${f.slug}/account/reset#t=`);
		const token = box.token();
		expect((await tokens(r.accountId)).map((t) => t.id)).toContain(hashToken(token));
		expect((await failure(verifyEmail(db, { token }))).code).toBe('VALIDATION'); // wrong purpose
		expect((await failure(reset(token, 'short'))).code).toBe('VALIDATION'); // does not consume

		await reset(token);
		expect((await accountRow(r.accountId)).emailVerifiedAt).toBeInstanceOf(Date);
		expect(await sessions(r.accountId)).toEqual([]);
		expect(await tokens(r.accountId)).toEqual([]);
		expect(await resolveGuestSession(db, r.token)).toBeNull();
		expect(await resolveGuestSession(db, second.token)).toBeNull();
		expect((await failure(login(f, r.email))).code).toBe('VALIDATION');
		expect((await resolveGuestSession(db, (await login(f, r.email, NEW_PASSWORD)).token))?.emailVerified).toBe(true);
		expect((await failure(reset(token))).code).toBe('VALIDATION');
		expect((await failure(verifyEmail(db, { token: box.token(0) }))).code).toBe('VALIDATION');
	});

	it('refuses an expired or superseded link', async () => {
		const f = await one();
		const r = await register(f);
		const box = outbox();
		await askReset(f, r.email, box.mail);
		await askReset(f, r.email, box.mail);
		expect(await tokens(r.accountId)).toHaveLength(1);
		expect((await failure(reset(box.token(0)))).code).toBe('VALIDATION');
		expect((await failure(reset(box.token(1), NEW_PASSWORD, later(HOUR + 60_000)))).code).toBe('VALIDATION');
		await login(f, r.email); // unchanged
	});

	it('lets exactly one of two concurrent resets win', async () => {
		const f = await one();
		const r = await register(f);
		const box = outbox();
		await askReset(f, r.email, box.mail);
		const passwords = ['first-password-1', 'second-password-2'];
		const rs = await Promise.allSettled(passwords.map((p) => reset(box.token(), p)));
		expect(codes(rs)).toEqual(['OK', 'VALIDATION']);
		const hash = (await accountRow(r.accountId)).passwordHash;
		expect(await Promise.all(passwords.map((p) => verifyPassword(p, hash)))).toEqual(rs.map((x) => x.status === 'fulfilled'));
	});

	it('silently drops the 4th mail within an hour and keeps the 3rd link working', async () => {
		const f = await one();
		const r = await register(f);
		const box = outbox();
		for (let i = 0; i < 4; i++) await askReset(f, r.email, box.mail);
		expect(box.sent).toHaveLength(3);
		expect((await tokens(r.accountId)).map((t) => t.id)).toEqual([hashToken(box.token(2))]);
		await reset(box.token(2));
		await login(f, r.email, NEW_PASSWORD);
	});

	it('keeps reset mail available after the confirmation mail cap is used up', async () => {
		const f = await one();
		const r = await register(f);
		const box = outbox();
		for (let i = 0; i < 4; i++) await sendVerification(db, r.accountId, box.mail);
		expect(box.sent).toHaveLength(3);
		await askReset(f, r.email, box.mail);
		expect(box.sent).toHaveLength(4);
	});
});

describe.skipIf(!TEST_DB_URL)('booking needs a guest account', () => {
	it('writes nothing without an account or with one from another hotel', async () => {
		const a = await one();
		const b = await one();
		for (const account of [undefined, null, b.account]) {
			expect((await failure(book(a, account))).code).toBe('UNAUTHENTICATED');
		}
		expect(await bookingRows(a)).toEqual([]);
		expect(await db.select().from(guestTable).where(eq(guestTable.propertyId, a.propertyId))).toEqual([]);
		expect(await db.select().from(reservation).where(eq(reservation.propertyId, a.propertyId))).toEqual([]);
		expect(await db.select().from(auditEvent).where(eq(auditEvent.propertyId, a.propertyId))).toEqual([]);
	});

	it('links the booking to an unverified account', async () => {
		const f = await one();
		const r = await register(f);
		expect(r.account.emailVerified).toBe(false);
		const ack = await book(f, r.account);
		expect((await bookingRows(f)).map((x) => [x.confirmationCode, x.guestAccountId])).toEqual([[ack.confirmationCode, r.accountId]]);
	});

	it('replays only to the account that booked, and only while signed in', async () => {
		const f = await one();
		const other = (await register(f)).account;
		const holdId = randomUUID();
		await hold(f, holdId);
		const ack = await book(f, f.account, { holdId });
		expect(await book(f, f.account, { holdId })).toEqual({ ...ack, replayed: true });
		expect(await failure(book(f, other, { holdId }))).toMatchObject({ code: 'CONFLICT', details: { bookedCode: ack.confirmationCode } });
		expect((await failure(book(f, null, { holdId }))).code).toBe('UNAUTHENTICATED');
		expect(await bookingRows(f)).toHaveLength(1);
	});

	it("lists only the signed-in account's own bookings", async () => {
		const f = await one();
		const elsewhere = await one();
		const other = (await register(f)).account;
		const own = await book(f, f.account);
		const theirs = await book(f, other);
		await executeCommand(
			CreateReservation,
			createFrontDeskReservation,
			{ roomTypeId: f.types[0]!.id, checkIn: IN, checkOut: OUT, adults: 1, guest: { ...guest, email: f.account.email } },
			{ db, actor: f.admin, now: NOW }
		);
		expect(await mine(f, f.account)).toEqual({
			currency: expect.any(String),
			bookings: [
				{ confirmationCode: own.confirmationCode, checkIn: IN, checkOut: OUT, totalCents: 11000, rooms: [{ roomTypeName: 'Std', status: 'CONFIRMED' }] }
			]
		});
		expect((await mine(f, other)).bookings.map((b) => b.confirmationCode)).toEqual([theirs.confirmationCode]);
		expect((await failure(mine(f, null))).code).toBe('UNAUTHENTICATED');
		expect((await failure(mine(f, elsewhere.account))).code).toBe('UNAUTHENTICATED');
	});

	it('leaves no password or token in the audit trail', async () => {
		const f = await one();
		const r = await register(f);
		const box = outbox();
		await sendVerification(db, r.accountId, box.mail);
		await askReset(f, r.email, box.mail);
		const session = await login(f, r.email);
		await book(f, r.account);
		await reset(box.token());
		const events = await db.select().from(auditEvent).where(eq(auditEvent.propertyId, f.propertyId));
		expect(events.map((e) => e.command)).toEqual(['bookingEngine.book']);
		const trail = JSON.stringify(events);
		for (const secret of [PASSWORD, NEW_PASSWORD, r.token, session.token, box.token(0), box.token(1)]) {
			expect(trail).not.toContain(secret);
		}
	});
});

describe.skipIf(!TEST_DB_URL)('my profile', () => {
	it('changes the name freely but the email only with the password, then asks for confirmation again', async () => {
		const f = await one();
		const r = await register(f);
		const other = await register(f);
		const box = outbox();
		await askReset(f, r.email, box.mail);
		await db.update(guestAccount).set({ emailVerifiedAt: new Date() }).where(eq(guestAccount.id, r.accountId));
		const input = { firstName: ' Bea ', lastName: 'Reyes', email: r.email, currentPassword: '' };

		expect(await updateProfile(db, r.accountId, input)).toEqual({ emailChanged: false });
		expect(await accountRow(r.accountId)).toMatchObject({ firstName: 'Bea', lastName: 'Reyes' });
		expect((await accountRow(r.accountId)).emailVerifiedAt).not.toBeNull();

		const email = newEmail();
		expect((await failure(updateProfile(db, r.accountId, { ...input, email }))).code).toBe('VALIDATION');
		expect((await failure(updateProfile(db, r.accountId, { ...input, email: other.email, currentPassword: PASSWORD }))).code).toBe('CONFLICT');
		expect(await accountRow(r.accountId)).toMatchObject({ email: r.email });
		expect(await tokens(r.accountId)).toHaveLength(1);

		expect(await updateProfile(db, r.accountId, { ...input, email: email.toUpperCase(), currentPassword: PASSWORD })).toEqual({ emailChanged: true });
		expect(await accountRow(r.accountId)).toMatchObject({ email, emailVerifiedAt: null });
		expect(await tokens(r.accountId)).toHaveLength(0);
		await login(f, email);
	});

	it('changes the password, keeping this session and signing out the others', async () => {
		const f = await one();
		const r = await register(f);
		await login(f, r.email);
		const wrong = { currentPassword: 'wrong-password', newPassword: NEW_PASSWORD };
		expect((await failure(changePassword(db, r.accountId, r.token, wrong))).code).toBe('VALIDATION');
		expect(await sessions(r.accountId)).toHaveLength(2);
		expect((await failure(changePassword(db, r.accountId, r.token, { currentPassword: PASSWORD, newPassword: 'short' }))).code).toBe('VALIDATION');

		await changePassword(db, r.accountId, r.token, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
		expect((await sessions(r.accountId)).map((s) => s.id)).toEqual([hashToken(r.token)]);
		await failure(login(f, r.email));
		await login(f, r.email, NEW_PASSWORD);
	});
});
