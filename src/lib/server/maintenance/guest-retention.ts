/**
 * Scheduled guest-data retention (PR-22): anonymises guests and deletes dormant online accounts
 * older than the cutoff. Actor-less and cross-tenant; one transaction per property. Irreversible.
 * Matching by email or account only ever protects a record, it never adds one.
 */
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { dateIn, todayIn, type IsoDate } from '$lib/shared/domain/dates';
import { LIVE_STATUSES, isAnonymised, retentionCutoff } from '$lib/shared/domain/erasure';
import type { ReservationStatus } from '$lib/shared/domain/enums';
import { recordAudit } from '../audit/record';
import type { DB, Executor } from '../db/client';
import { booking, guest, guestAccount, guestSession, property, reservation, staffUser } from '../db/schema';
import { anonymiseGuests, deleteGuestAccounts, findBlockers, lockAccounts, lockErasable } from '../domain/guest-erasure';

export interface RetentionOptions {
	months: number;
	propertySlug?: string;
	apply: boolean;
	now: Date;
}

export interface RetentionResult {
	slug: string;
	cutoff: string;
	guests: number;
	blocked: number;
	accounts: number;
}

interface Scope {
	propertyId: string;
	timezone: string;
	cutoff: IsoDate;
	now: Date;
}

/** Each eligible id with the accounts of its connected group. */
interface Selection {
	guests: Map<string, string[]>;
	accounts: Map<string, string[]>;
}

/** Union-find over guest and account ids; returns the group representative of an id. */
function connect(edges: readonly (readonly [string, string])[]): (id: string) => string {
	const parent = new Map<string, string>();
	const find = (id: string): string => {
		let root = id;
		while (parent.has(root)) root = parent.get(root)!;
		let node = id;
		while (node !== root) {
			const next = parent.get(node)!;
			parent.set(node, root);
			node = next;
		}
		return root;
	};
	for (const [a, b] of edges) {
		const [rootA, rootB] = [find(a), find(b)];
		if (rootA !== rootB) parent.set(rootA, rootB);
	}
	return find;
}

/** Records under one email form one chain, so they end up in one group. */
function emailEdges(records: readonly { id: string; email: string | null }[]): [string, string][] {
	const first = new Map<string, string>();
	return records.flatMap(({ id, email }): [string, string][] => {
		if (!email) return [];
		const head = first.get(email);
		if (head !== undefined) return [[head, id]];
		first.set(email, id);
		return [];
	});
}

/**
 * Read-only. A guest or account qualifies only when nothing in its connected group (same email, or an
 * account and the guests on its bookings, followed to a fixed point) has a recent or live stay.
 */
async function selectEligible(db: Executor, { propertyId, timezone, cutoff, now }: Scope): Promise<Selection> {
	const guests = await db
		.select({
			id: guest.id,
			firstName: guest.firstName,
			lastName: guest.lastName,
			email: sql<string | null>`lower(${guest.email})`,
			createdAt: guest.createdAt
		})
		.from(guest)
		.where(eq(guest.propertyId, propertyId));
	const accounts = await db
		.select({ id: guestAccount.id, email: sql<string>`lower(${guestAccount.email})`, createdAt: guestAccount.createdAt })
		.from(guestAccount)
		.where(eq(guestAccount.propertyId, propertyId));
	const bookings = await db
		.select({ id: booking.id, guestId: booking.guestId, accountId: booking.guestAccountId })
		.from(booking)
		.where(eq(booking.propertyId, propertyId));
	const stays = await db
		.select({ guestId: reservation.guestId, bookingId: reservation.bookingId, checkOut: reservation.checkOut, status: reservation.status })
		.from(reservation)
		.where(eq(reservation.propertyId, propertyId));
	const sessions = await db
		.select({ accountId: guestSession.accountId })
		.from(guestSession)
		.innerJoin(guestAccount, and(eq(guestAccount.id, guestSession.accountId), eq(guestAccount.propertyId, propertyId)))
		.where(gt(guestSession.expiresAt, now));

	const accountOfBooking = new Map(bookings.flatMap((b) => (b.accountId ? [[b.id, b.accountId] as const] : [])));
	const groupOf = connect([
		...emailEdges([...guests, ...accounts]),
		...bookings.flatMap((b): [string, string][] => (b.accountId ? [[b.accountId, b.guestId]] : [])),
		...stays.flatMap((s): [string, string][] => {
			const accountId = s.bookingId ? accountOfBooking.get(s.bookingId) : undefined;
			return accountId ? [[accountId, s.guestId]] : [];
		})
	]);

	const live: readonly ReservationStatus[] = LIVE_STATUSES;
	const protectedGroups = new Set(stays.filter((s) => s.checkOut >= cutoff || live.includes(s.status)).map((s) => groupOf(s.guestId)));
	const lastCheckOut = new Map<string, IsoDate>();
	for (const s of stays) {
		if (s.checkOut > (lastCheckOut.get(s.guestId) ?? '')) lastCheckOut.set(s.guestId, s.checkOut);
	}
	const signedIn = new Set(sessions.map((s) => s.accountId));
	const groupAccounts = new Map<string, string[]>();
	for (const a of accounts) {
		const group = groupOf(a.id);
		groupAccounts.set(group, [...(groupAccounts.get(group) ?? []), a.id]);
	}
	const withGroupAccounts = (id: string): [string, string[]] => [id, groupAccounts.get(groupOf(id)) ?? []];

	return {
		guests: new Map(
			guests
				.filter(
					(g) =>
						!isAnonymised(g) &&
						(lastCheckOut.get(g.id) ?? dateIn(g.createdAt, timezone)) < cutoff &&
						!protectedGroups.has(groupOf(g.id))
				)
				.map((g) => withGroupAccounts(g.id))
		),
		accounts: new Map(
			accounts
				.filter((a) => dateIn(a.createdAt, timezone) < cutoff && !signedIn.has(a.id) && !protectedGroups.has(groupOf(a.id)))
				.map((a) => withGroupAccounts(a.id))
		)
	};
}

/** Step-1 ids that still qualify and whose group holds no account we have not locked. */
function confirmed(before: Map<string, string[]>, fresh: Map<string, string[]>, locked: ReadonlySet<string>): string[] {
	return [...before.keys()].filter((id) => fresh.get(id)?.every((accountId) => locked.has(accountId)) === true);
}

/** The staff user a property's retention run is audited under. */
async function findSystemUser(db: Executor, propertyId: string) {
	const [system] = await db
		.select({ id: staffUser.id, name: staffUser.name, email: staffUser.email })
		.from(staffUser)
		.where(and(eq(staffUser.propertyId, propertyId), eq(staffUser.isSystem, true)));
	return system;
}

/** What `--apply` would do now, null where it would skip. Runs in a read-only transaction. */
function previewProperty(db: DB, scope: Scope): Promise<Omit<RetentionResult, 'slug' | 'cutoff'> | null> {
	return db.transaction(
		async (tx) => {
			if (!(await findSystemUser(tx, scope.propertyId))) return null;

			const selected = await selectEligible(tx, scope);
			const guestIds = [...selected.guests.keys()];
			const accountIds = [...selected.accounts.keys()];
			const blockers = await findBlockers(tx, scope.propertyId, { guestIds, accountIds });
			return {
				guests: guestIds.length - blockers.guests.length,
				blocked: blockers.guests.length,
				accounts: accountIds.length - blockers.accounts.length
			};
		},
		{ isolationLevel: 'repeatable read', accessMode: 'read only' }
	);
}

/** Returns null, having written nothing, when the property has no system user to audit under. */
function applyProperty(db: DB, scope: Scope, months: number): Promise<Omit<RetentionResult, 'slug' | 'cutoff'> | null> {
	const { propertyId, cutoff, now } = scope;
	return db.transaction(
		async (tx) => {
			const system = await findSystemUser(tx, propertyId);
			if (!system) return null;

			const selected = await selectEligible(tx, scope);
			const toLock = new Set([...selected.accounts.keys(), ...selected.accounts.values(), ...selected.guests.values()].flat());
			const locked = new Set(await lockAccounts(tx, propertyId, [...toLock]));

			// A booking or sign-in may have committed while we waited for the locks.
			const fresh = await selectEligible(tx, scope);
			const guestIds = confirmed(selected.guests, fresh.guests, locked);
			const dormantIds = confirmed(selected.accounts, fresh.accounts, locked);

			const { eligible, blockedGuests, blockedAccounts } = await lockErasable(tx, propertyId, { guestIds, accountIds: dormantIds });
			const blockedIds = new Set(blockedAccounts.map((a) => a.accountId));

			const changed = await anonymiseGuests(tx, propertyId, eligible);
			const accounts = await deleteGuestAccounts(
				tx,
				propertyId,
				dormantIds.filter((id) => !blockedIds.has(id))
			);
			const result = { guests: changed.guests, blocked: blockedGuests.length, accounts };

			if (changed.guests + changed.bookings + changed.folios + accounts > 0) {
				await recordAudit(tx, {
					command: 'guests.retention',
					actor: { userId: system.id, propertyId, role: 'ADMIN', name: system.name, email: system.email },
					input: { months, cutoff },
					result,
					now
				});
			}
			return result;
		},
		// Every statement must see what committed before it, so the re-check is real.
		{ isolationLevel: 'read committed' }
	);
}

/** Dry run unless `apply`. Returns one row per processed property: ids never leave this module. */
export async function runGuestRetention(db: DB, opts: RetentionOptions): Promise<RetentionResult[]> {
	const { months, propertySlug, apply, now } = opts;
	const properties = await db
		.select({ id: property.id, slug: property.slug, timezone: property.timezone })
		.from(property)
		.where(propertySlug === undefined ? undefined : eq(property.slug, propertySlug))
		.orderBy(asc(property.slug));
	if (propertySlug !== undefined && properties.length === 0) throw new Error(`Property not found: ${propertySlug}`);

	const results: RetentionResult[] = [];
	for (const p of properties) {
		const cutoff = retentionCutoff(todayIn(p.timezone, now), months);
		const scope: Scope = { propertyId: p.id, timezone: p.timezone, cutoff, now };
		const counts = apply ? await applyProperty(db, scope, months) : await previewProperty(db, scope);
		if (!counts) {
			console.warn(`[${p.slug}] no system user to audit under, skipped`);
			continue;
		}
		results.push({ slug: p.slug, cutoff, ...counts });
	}
	return results;
}
