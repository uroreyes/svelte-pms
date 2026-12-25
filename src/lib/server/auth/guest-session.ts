/** Online-booking guest sessions. Separate table and cookie from staff: neither token resolves as the other. */
import { and, eq, gt, lt } from 'drizzle-orm';
import type { DB, Executor } from '../db/client';
import { guestAccount, guestSession, property } from '../db/schema';
import { hashToken, newToken } from './session';

// shortcut: one guest login per browser (signing in at hotel B signs out hotel A), use a cookie per property if guests need both.
export const GUEST_COOKIE = 'pms_guest';
export const GUEST_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface GuestAccount {
	accountId: string;
	propertyId: string;
	propertySlug: string;
	firstName: string;
	lastName: string;
	email: string;
	emailVerified: boolean;
}

/** Returns the raw cookie token; only its hash is stored. */
export async function createGuestSession(db: Executor, accountId: string, now = new Date()): Promise<string> {
	const token = newToken();
	await db.insert(guestSession).values({ id: hashToken(token), accountId, expiresAt: new Date(now.getTime() + GUEST_SESSION_TTL_MS) });
	// opportunistic cleanup
	await db.delete(guestSession).where(lt(guestSession.expiresAt, now));
	return token;
}

export async function resolveGuestSession(db: DB, token: string | undefined, now = new Date()): Promise<GuestAccount | null> {
	if (!token || token.length > 128) return null;
	const [row] = await db
		.select({
			accountId: guestAccount.id,
			propertyId: guestAccount.propertyId,
			propertySlug: property.slug,
			firstName: guestAccount.firstName,
			lastName: guestAccount.lastName,
			email: guestAccount.email,
			emailVerifiedAt: guestAccount.emailVerifiedAt
		})
		.from(guestSession)
		.innerJoin(guestAccount, eq(guestAccount.id, guestSession.accountId))
		.innerJoin(property, eq(property.id, guestAccount.propertyId))
		.where(and(eq(guestSession.id, hashToken(token)), gt(guestSession.expiresAt, now)))
		.limit(1);
	if (!row) return null;
	const { emailVerifiedAt, ...account } = row;
	return { ...account, emailVerified: emailVerifiedAt !== null };
}

export async function revokeGuestSession(db: DB, token: string): Promise<void> {
	await db.delete(guestSession).where(eq(guestSession.id, hashToken(token)));
}
