/** Guest account flows: sign up, log in, confirm email, reset password. Never log input, tokens or links. */
import { and, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { propertySlug, shortText, staffEmail } from '$lib/shared/cqrs/schemas';
import { PASSWORD_MAX_LENGTH } from '$lib/shared/domain/staff';
import { conflict, invalid } from '../cqrs/errors';
import { parseInput } from '../cqrs/execute';
import type { DB, Tx } from '../db/client';
import { guestAccount, guestSession, guestToken, property } from '../db/schema';
import { loadPropertyBySlug } from '../domain/property';
import type { GuestMail } from '../mail';
import { rateLimit } from '../security/rate-limit';
import { createGuestSession } from './guest-session';
import { hashPassword, verifyPassword } from './password';
import { hashToken, newToken } from './session';

type TokenPurpose = 'VERIFY' | 'RESET';

const HOUR_MS = 60 * 60 * 1000;
const TOKEN_TTL_MS: Record<TokenPurpose, number> = { VERIFY: 24 * HOUR_MS, RESET: HOUR_MS };

const newPassword = z.string().min(8, 'Password must be at least 8 characters').max(PASSWORD_MAX_LENGTH);
const rawToken = z.string().max(128);

const registerInput = z.object({
	property: propertySlug,
	firstName: shortText(60),
	lastName: shortText(60),
	email: staffEmail,
	password: newPassword
});
const loginInput = z.object({ property: propertySlug, email: staffEmail, password: z.string().min(1).max(PASSWORD_MAX_LENGTH) });
const resetRequestInput = z.object({ property: propertySlug, email: staffEmail });
const resetInput = z.object({ token: rawToken, password: newPassword });
const verifyInput = z.object({ token: rawToken });

const badLogin = () => invalid('Invalid email or password.');
const badLink = () => invalid('This link is invalid or has expired');

// Used to equalise timing when the email is unknown.
const dummyHash = hashPassword('timing-equaliser-not-a-real-password');

export async function registerGuest(
	db: DB,
	raw: { property: string; firstName: string; lastName: string; email: string; password: string },
	now = new Date()
): Promise<{ token: string; accountId: string }> {
	const input = parseInput(registerInput, raw);
	const p = await loadPropertyBySlug(db, input.property);
	const passwordHash = await hashPassword(input.password);
	return db.transaction(async (tx) => {
		const [row] = await tx
			.insert(guestAccount)
			.values({ propertyId: p.id, email: input.email, firstName: input.firstName, lastName: input.lastName, passwordHash })
			.onConflictDoNothing({ target: [guestAccount.propertyId, guestAccount.email] })
			.returning({ id: guestAccount.id });
		if (!row) throw conflict('An account with this email already exists — log in instead.');
		return { token: await createGuestSession(tx, row.id, now), accountId: row.id };
	});
}

export async function loginGuest(
	db: DB,
	raw: { property: string; email: string; password: string },
	now = new Date()
): Promise<{ token: string }> {
	const input = parseInput(loginInput, raw);
	const p = await loadPropertyBySlug(db, input.property);
	const [account] = await db
		.select({ id: guestAccount.id, passwordHash: guestAccount.passwordHash })
		.from(guestAccount)
		.where(and(eq(guestAccount.propertyId, p.id), eq(guestAccount.email, input.email)))
		.limit(1);
	const ok = await verifyPassword(input.password, account?.passwordHash ?? (await dummyHash));
	if (!account || !ok) throw badLogin();
	return db.transaction(async (tx) => {
		// A reset may have committed since the check; the share lock makes a later one wait, then delete this session.
		const [current] = await tx
			.select({ passwordHash: guestAccount.passwordHash })
			.from(guestAccount)
			.where(eq(guestAccount.id, account.id))
			.for('share');
		if (current?.passwordHash !== account.passwordHash) throw badLogin();
		return { token: await createGuestSession(tx, account.id, now) };
	});
}

/** Three mails per account per hour, both purposes together. Check before touching tokens, so the last link stays valid. */
// Separate caps: whoever registered someone else's address must not be able to use up their reset mail.
const mailAllowed = (accountId: string, purpose: 'VERIFY' | 'RESET') => rateLimit(`guest-mail:${purpose}:${accountId}`, 3, HOUR_MS);

/** Replaces the account's earlier token of the same purpose. Returns the raw token; only its hash is stored. */
async function issueToken(db: DB, accountId: string, purpose: TokenPurpose, now: Date): Promise<string> {
	const token = newToken();
	const fresh = { id: hashToken(token), expiresAt: new Date(now.getTime() + TOKEN_TTL_MS[purpose]) };
	await db
		.insert(guestToken)
		.values({ ...fresh, accountId, purpose })
		.onConflictDoUpdate({ target: [guestToken.accountId, guestToken.purpose], set: fresh });
	return token;
}

/** Single use: the token row is gone once this returns. Returns the account id. */
async function consumeToken(tx: Tx, token: string, purpose: TokenPurpose, now: Date): Promise<string> {
	const [row] = await tx
		.delete(guestToken)
		.where(and(eq(guestToken.id, hashToken(token)), eq(guestToken.purpose, purpose), gt(guestToken.expiresAt, now)))
		.returning({ accountId: guestToken.accountId });
	if (!row) throw badLink();
	return row.accountId;
}

export async function sendVerification(db: DB, accountId: string, mail: GuestMail, now = new Date()): Promise<void> {
	const [account] = await db
		.select({ email: guestAccount.email, verifiedAt: guestAccount.emailVerifiedAt, slug: property.slug, hotel: property.name })
		.from(guestAccount)
		.innerJoin(property, eq(property.id, guestAccount.propertyId))
		.where(eq(guestAccount.id, accountId))
		.limit(1);
	if (!account || account.verifiedAt || !mailAllowed(accountId, 'VERIFY')) return;
	const token = await issueToken(db, accountId, 'VERIFY', now);
	await mail.send({
		to: account.email,
		subject: `Confirm your email - ${account.hotel}`,
		text: [
			`Confirm your email address for your ${account.hotel} account:`,
			`${mail.appUrl}/book/${account.slug}/account/verify#t=${token}`,
			'The link works once and expires in 24 hours. If you did not create an account, ignore this email.'
		].join('\n\n')
	});
}

export async function requestPasswordReset(
	db: DB,
	raw: { property: string; email: string },
	mail: GuestMail,
	now = new Date()
): Promise<void> {
	const input = parseInput(resetRequestInput, raw);
	const p = await loadPropertyBySlug(db, input.property);
	const [account] = await db
		.select({ id: guestAccount.id, email: guestAccount.email })
		.from(guestAccount)
		.where(and(eq(guestAccount.propertyId, p.id), eq(guestAccount.email, input.email)))
		.limit(1);
	if (!account || !mailAllowed(account.id, 'RESET')) return;
	const token = await issueToken(db, account.id, 'RESET', now);
	await mail.send({
		to: account.email,
		subject: `Reset your password - ${p.name}`,
		text: [
			`Set a new password for your ${p.name} account:`,
			`${mail.appUrl}/book/${p.slug}/account/reset#t=${token}`,
			'The link works once and expires in 1 hour. If you did not ask for this, ignore this email.'
		].join('\n\n')
	});
}

export async function resetPassword(db: DB, raw: { token: string; password: string }, now = new Date()): Promise<void> {
	const input = parseInput(resetInput, raw);
	const passwordHash = await hashPassword(input.password);
	await db.transaction(async (tx) => {
		const accountId = await consumeToken(tx, input.token, 'RESET', now);
		// Tokens before the account row, the same order as verifyEmail, so the two cannot deadlock.
		await tx.delete(guestToken).where(eq(guestToken.accountId, accountId));
		await tx
			.update(guestAccount)
			.set({ passwordHash, emailVerifiedAt: sql`coalesce(${guestAccount.emailVerifiedAt}, ${now.toISOString()}::timestamptz)` })
			.where(eq(guestAccount.id, accountId));
		await tx.delete(guestSession).where(eq(guestSession.accountId, accountId));
	});
}

export async function verifyEmail(db: DB, raw: { token: string }, now = new Date()): Promise<void> {
	const input = parseInput(verifyInput, raw);
	await db.transaction(async (tx) => {
		const accountId = await consumeToken(tx, input.token, 'VERIFY', now);
		await tx.update(guestAccount).set({ emailVerifiedAt: now }).where(eq(guestAccount.id, accountId));
	});
}
