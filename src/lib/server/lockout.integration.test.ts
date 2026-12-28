/**
 * PR-26: 10 bad passwords lock the account for 15 minutes, against a real Postgres. Only DATABASE_URL is replaced.
 * The attempt counter is process-wide, so every test uses its own email or user.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { DB } from './db/client';
import { auditEvent, guestAccount, guestSession, session, staffUser } from './db/schema';
import { getDb } from './db';
import type { Actor } from './cqrs/actor';
import { DomainError } from './cqrs/errors';
import { executeCommand } from './cqrs/execute';
import { changePassword, loginGuest, updateProfile } from './auth/guest-account';
import { hashPassword, verifyPassword } from './auth/password';
import { SESSION_COOKIE } from './auth/session';
import { LOCKOUT_MS } from './security/rate-limit';
import { addStaff, makeProperty, NOW, openTestDb, TEST_DB_URL, type Fixture } from './testkit';
import { ChangeOwnPassword } from '$lib/features/account/change-password/contract';
import { changeOwnPassword } from '$lib/features/account/change-password/handler.server';
import { actions } from '../../routes/login/+page.server';

vi.mock('$env/dynamic/private', () => ({ env: { DATABASE_URL: process.env.TEST_DATABASE_URL } }));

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
	vi.useRealTimers();
});

const PASSWORD = 'correct-horse-battery-9';
const NEW_PASSWORD = 'Battery-Staple-Pw7!';
const WRONG = 'wrong-password-123';
const LOCKED = 'Too many failed attempts. Try again in 15 minutes.';
const BAD_LOGIN = 'Invalid email or password.';

const times = <T>(n: number, fn: (i: number) => Promise<T>) =>
	Array.from({ length: n }).reduce<Promise<T[]>>(async (acc, _, i) => [...(await acc), await fn(i)], Promise.resolve([]));
const repeat = <T>(n: number, value: T): T[] => Array.from({ length: n }, () => value);

const hotel = () => makeProperty(db, [['Std', 10000, 1]]);
const unknownEmail = () => `nobody-${randomUUID()}@example.test`;

type SignIn = NonNullable<typeof actions.default>;
const signIn: SignIn = actions.default!;

/** One POST to the staff login action, from a fresh address unless given, so the per-address limit stays out of the way. */
async function staffLogin(email: string, password: string, address: string = randomUUID()) {
	const cookies: string[] = [];
	const event = {
		request: new Request('http://test/login', { method: 'POST', body: new URLSearchParams({ email, password }) }),
		cookies: { set: (name: string) => void cookies.push(name) },
		getClientAddress: () => address,
		url: new URL('http://test/login')
	} as unknown as Parameters<SignIn>[0];
	try {
		const result = (await signIn(event)) as { status: number; data: { message: string } };
		return { status: result.status, message: result.data.message as string | null, cookies };
	} catch (e) {
		const redirected = e as { status?: number; location?: string };
		if (redirected.status !== 303) throw e;
		return { status: 303, message: null, cookies };
	}
}
const answer = (r: { status: number; message: string | null }) => [r.status, r.message];

async function staff() {
	const f = await hotel();
	const actor = await addStaff(db, f, { role: 'MANAGER', password: PASSWORD });
	return { f, actor };
}
const staffSessions = (userId: string) => db.select().from(session).where(eq(session.userId, userId));
const failedLoginRows = (f: Fixture) =>
	db
		.select({ id: auditEvent.id })
		.from(auditEvent)
		.where(and(eq(auditEvent.propertyId, f.propertyId), eq(auditEvent.command, 'auth.loginFailed')));

/** Sets the fixture guest's password so `loginGuest` can succeed. */
async function guestWithPassword(email?: string) {
	const f = await hotel();
	const address = email ?? f.account.email;
	await db
		.update(guestAccount)
		.set({ email: address, passwordHash: await hashPassword(PASSWORD) })
		.where(eq(guestAccount.id, f.account.accountId));
	return { f, email: address };
}
const guestSessions = (accountId: string) => db.select().from(guestSession).where(eq(guestSession.accountId, accountId));

/** 'OK' or `CODE: message` of a DomainError. */
const outcome = (p: Promise<unknown>) =>
	p.then(
		() => 'OK',
		(e: unknown) => {
			if (!(e instanceof DomainError)) throw e;
			return `${e.code}: ${e.message}`;
		}
	);
const guestLogin = (f: Fixture, email: string, password: string) => outcome(loginGuest(db, { property: f.slug, email, password }));
const GUEST_BAD = `VALIDATION: ${BAD_LOGIN}`;
const RATE_LIMITED = `RATE_LIMITED: ${LOCKED}`;

const change = (actor: Actor, currentPassword: string) =>
	outcome(executeCommand(ChangeOwnPassword, changeOwnPassword, { currentPassword, newPassword: NEW_PASSWORD }, { db, actor, now: NOW }));
const BAD_CURRENT = 'VALIDATION: Current password is incorrect';
const storedHash = async (userId: string) =>
	(await db.select({ hash: staffUser.passwordHash }).from(staffUser).where(eq(staffUser.id, userId)))[0]!.hash;

describe.skipIf(!TEST_DB_URL)('staff sign-in lockout', () => {
	it('refuses the correct password after 10 failures from 10 different addresses, with no session', async () => {
		const { f, actor } = await staff();
		const failures = await times(10, (i) => staffLogin(actor.email, WRONG, `203.0.113.${i + 1}`));
		expect(failures.map(answer)).toEqual(repeat(10, [400, BAD_LOGIN]));

		const locked = await staffLogin(actor.email, PASSWORD, '198.51.100.1');
		expect(answer(locked)).toEqual([429, LOCKED]);
		expect(locked.cookies).toEqual([]);
		expect(await staffSessions(actor.userId)).toEqual([]);
		// The refused attempt is audited like the 10 failures.
		expect(await failedLoginRows(f)).toHaveLength(11);
	});

	it('counts differently typed forms of one email together', async () => {
		const { actor } = await staff();
		await times(10, (i) => staffLogin(i % 2 ? `  ${actor.email.toUpperCase()} ` : actor.email, WRONG));
		expect(answer(await staffLogin(actor.email, PASSWORD))).toEqual([429, LOCKED]);
	});

	it('stays locked until 15 minutes after the 10th failure, and refused attempts do not extend it', async () => {
		const { actor } = await staff();
		// The lock starts in the past, so the clock never runs ahead of the real one (session cleanup is global).
		const lockedAt = Date.now() - LOCKOUT_MS;
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(lockedAt);
		await times(10, () => staffLogin(actor.email, WRONG));

		vi.setSystemTime(lockedAt + LOCKOUT_MS - 1000);
		expect(answer(await staffLogin(actor.email, PASSWORD))).toEqual([429, LOCKED]);
		expect(await staffSessions(actor.userId)).toEqual([]);

		vi.setSystemTime(lockedAt + LOCKOUT_MS);
		const unlocked = await staffLogin(actor.email, PASSWORD);
		expect(unlocked.status).toBe(303);
		expect(unlocked.cookies).toEqual([SESSION_COOKIE]);
		expect(await staffSessions(actor.userId)).toHaveLength(1);
	});

	it('starts the count again after a successful sign-in before the 10th failure', async () => {
		const { actor } = await staff();
		await times(9, () => staffLogin(actor.email, WRONG));
		expect((await staffLogin(actor.email, PASSWORD)).status).toBe(303);

		const failures = await times(10, () => staffLogin(actor.email, WRONG));
		expect(failures.map(answer)).toEqual(repeat(10, [400, BAD_LOGIN]));
		expect(answer(await staffLogin(actor.email, PASSWORD))).toEqual([429, LOCKED]);
	});

	it('locks an unknown email with the same answers as a real one', async () => {
		const email = unknownEmail();
		const failures = await times(10, () => staffLogin(email, WRONG));
		expect(failures.map(answer)).toEqual(repeat(10, [400, BAD_LOGIN]));
		expect(answer(await staffLogin(email, WRONG))).toEqual([429, LOCKED]);
	});

	it('lets at most 10 of 25 parallel wrong passwords reach verification', async () => {
		const { actor } = await staff();
		const results = await Promise.all(Array.from({ length: 25 }, () => staffLogin(actor.email, WRONG)));
		expect(results.filter((r) => r.status === 400 && r.message === BAD_LOGIN)).toHaveLength(10);
		expect(results.filter((r) => r.status === 429 && r.message === LOCKED)).toHaveLength(15);
		expect(await staffSessions(actor.userId)).toEqual([]);
	});
});

describe.skipIf(!TEST_DB_URL)('guest sign-in lockout', () => {
	it('refuses the correct password after 10 failures, with no session', async () => {
		const { f, email } = await guestWithPassword();
		expect(await times(10, () => guestLogin(f, email, WRONG))).toEqual(repeat(10, GUEST_BAD));
		expect(await guestLogin(f, email.toUpperCase(), PASSWORD)).toBe(RATE_LIMITED);
		expect(await guestSessions(f.account.accountId)).toEqual([]);
	});

	it('does not lock the same email at another property', async () => {
		const a = await guestWithPassword();
		const b = await guestWithPassword(a.email);
		await times(10, () => guestLogin(a.f, a.email, WRONG));
		expect(await guestLogin(a.f, a.email, PASSWORD)).toBe(RATE_LIMITED);

		expect(await guestLogin(b.f, b.email, PASSWORD)).toBe('OK');
		expect(await guestSessions(b.f.account.accountId)).toHaveLength(1);
	});

	it('starts the count again after a successful sign-in before the 10th failure', async () => {
		const { f, email } = await guestWithPassword();
		await times(9, () => guestLogin(f, email, WRONG));
		expect(await guestLogin(f, email, PASSWORD)).toBe('OK');
		expect(await times(10, () => guestLogin(f, email, WRONG))).toEqual(repeat(10, GUEST_BAD));
		expect(await guestLogin(f, email, PASSWORD)).toBe(RATE_LIMITED);
	});

	it('locks an unknown email with the same answers as a real one', async () => {
		const f = await hotel();
		const email = unknownEmail();
		expect(await times(10, () => guestLogin(f, email, WRONG))).toEqual(repeat(10, GUEST_BAD));
		expect(await guestLogin(f, email, WRONG)).toBe(RATE_LIMITED);
	});

	it('lets at most 10 of 25 parallel wrong passwords reach verification', async () => {
		const { f, email } = await guestWithPassword();
		const results = await Promise.all(Array.from({ length: 25 }, () => guestLogin(f, email, WRONG)));
		expect(results.filter((r) => r === GUEST_BAD)).toHaveLength(10);
		expect(results.filter((r) => r === RATE_LIMITED)).toHaveLength(15);
		expect(await guestSessions(f.account.accountId)).toEqual([]);
	});
});

describe.skipIf(!TEST_DB_URL)('change own password lockout', () => {
	it('refuses the 11th attempt even with the correct current password, leaving the password unchanged', async () => {
		const { actor } = await staff();
		const before = await storedHash(actor.userId);
		expect(await times(10, () => change(actor, WRONG))).toEqual(repeat(10, BAD_CURRENT));
		expect(await change(actor, PASSWORD)).toBe(RATE_LIMITED);
		expect(await storedHash(actor.userId)).toBe(before);
	});

	it('starts the count again after a successful change', async () => {
		const { actor } = await staff();
		await times(9, () => change(actor, WRONG));
		expect(await change(actor, PASSWORD)).toBe('OK');
		expect(await verifyPassword(NEW_PASSWORD, await storedHash(actor.userId))).toBe(true);
		expect(await times(10, () => change(actor, WRONG))).toEqual(repeat(10, BAD_CURRENT));
		expect(await change(actor, WRONG)).toBe(RATE_LIMITED);
	});
});

describe.skipIf(!TEST_DB_URL)('guest password re-check lockout', () => {
	const changeGuest = (accountId: string, currentPassword: string) =>
		outcome(changePassword(db, accountId, 'this-session', { currentPassword, newPassword: NEW_PASSWORD }));
	const changeEmail = (accountId: string, currentPassword: string, email = unknownEmail()) =>
		outcome(updateProfile(db, accountId, { firstName: 'Ana', lastName: 'Cruz', email, currentPassword }));
	const account = async (accountId: string) => (await db.select().from(guestAccount).where(eq(guestAccount.id, accountId)))[0]!;
	const BAD_GUEST_CURRENT = 'VALIDATION: Your current password is not correct.';

	it('changePassword refuses the 11th attempt even with the correct password, leaving it unchanged', async () => {
		const { f } = await guestWithPassword();
		const id = f.account.accountId;
		const before = (await account(id)).passwordHash;
		expect(await times(10, () => changeGuest(id, WRONG))).toEqual(repeat(10, BAD_GUEST_CURRENT));
		expect(await changeGuest(id, PASSWORD)).toBe(RATE_LIMITED);
		expect((await account(id)).passwordHash).toBe(before);
	});

	it('updateProfile refuses an email change after 10 wrong passwords; a name-only edit still works', async () => {
		const { f, email } = await guestWithPassword();
		const id = f.account.accountId;
		expect(await times(10, () => changeEmail(id, WRONG))).toEqual(repeat(10, BAD_GUEST_CURRENT));
		expect(await changeEmail(id, PASSWORD)).toBe(RATE_LIMITED);
		expect((await account(id)).email).toBe(email);
		expect(await changeEmail(id, '', email)).toBe('OK');
		expect(await changeEmail(id, PASSWORD)).toBe(RATE_LIMITED);
	});

	it('shares one count between both, and a successful change starts it again', async () => {
		const { f } = await guestWithPassword();
		const id = f.account.accountId;
		await times(5, () => changeGuest(id, WRONG));
		await times(4, () => changeEmail(id, WRONG));
		expect(await changeEmail(id, PASSWORD)).toBe('OK');
		expect(await times(10, () => changeGuest(id, WRONG))).toEqual(repeat(10, BAD_GUEST_CURRENT));
		expect(await changeEmail(id, PASSWORD)).toBe(RATE_LIMITED);
	});
});
