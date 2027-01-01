/**
 * Guest erasure kernel, shared by manual erase, its preview and the retention run (PR-22).
 * Every statement is property-scoped. Ledger and audit tables are never written.
 * Lock order: guest_account → reservation (by id) → folio.
 */
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { ANONYMISED, LIVE_STATUSES } from '$lib/shared/domain/erasure';
import type { ReservationStatus } from '$lib/shared/domain/enums';
import type { Executor, Tx } from '../db/client';
import { booking, folio, guest, guestAccount, reservation } from '../db/schema';
import { notFound } from '../cqrs/errors';
import { lockReservationFolios } from './folio';

export type Reason = 'LIVE_STAY' | 'OPEN_BALANCE';

export interface ErasureIds {
	guestIds: string[];
	accountIds: string[];
}

export interface Blockers {
	guests: { guestId: string; reason: Reason }[];
	accounts: { accountId: string; reason: Reason }[];
}

/**
 * The matching rule of manual erasure: the reservation's guest, every guest of the property under
 * the same email, and the account under that email. Other emails on the account's bookings are not followed.
 */
export async function matchGuests(db: Executor, propertyId: string, reservationId: string): Promise<{ email: string | null } & ErasureIds> {
	const [target] = await db
		.select({ guestId: guest.id, email: guest.email })
		.from(reservation)
		.innerJoin(guest, and(eq(guest.id, reservation.guestId), eq(guest.propertyId, propertyId)))
		.where(and(eq(reservation.id, reservationId), eq(reservation.propertyId, propertyId)));
	if (!target) throw notFound('Reservation');
	const { email } = target;
	if (!email) return { email: null, guestIds: [target.guestId], accountIds: [] };

	const sameEmail = await db
		.select({ id: guest.id })
		.from(guest)
		.where(and(eq(guest.propertyId, propertyId), sql`lower(${guest.email}) = lower(${email}::text)`));
	const accounts = await db
		.select({ id: guestAccount.id })
		.from(guestAccount)
		.where(and(eq(guestAccount.propertyId, propertyId), sql`${guestAccount.email} = lower(${email}::text)`));
	return {
		email,
		guestIds: [...new Set([target.guestId, ...sameEmail.map((g) => g.id)])].sort(),
		accountIds: accounts.map((a) => a.id).sort()
	};
}

/** Reservations of the guests, or on any booking of the accounts. */
function reservationsOf(db: Executor, propertyId: string, { guestIds, accountIds }: ErasureIds) {
	const accountBookings = db
		.select({ id: booking.id })
		.from(booking)
		.where(and(eq(booking.propertyId, propertyId), inArray(booking.guestAccountId, accountIds)));
	return and(
		eq(reservation.propertyId, propertyId),
		or(inArray(reservation.guestId, guestIds), inArray(reservation.bookingId, accountBookings))
	);
}

/** One entry per blocked id; a live stay outranks an open balance. */
function reasonsFor(ids: readonly string[], rows: readonly { id: string | null; live: boolean }[]): { id: string; reason: Reason }[] {
	return [...ids].sort().flatMap((id) => {
		const own = rows.filter((r) => r.id === id);
		if (own.length === 0) return [];
		return [{ id, reason: own.some((r) => r.live) ? ('LIVE_STAY' as const) : ('OPEN_BALANCE' as const) }];
	});
}

/** Read-only. A live stay, or an open folio with a balance, blocks the guest or the account that booked it. */
export async function findBlockers(db: Executor, propertyId: string, ids: ErasureIds): Promise<Blockers> {
	const rows = await db
		.select({ guestId: reservation.guestId, accountId: booking.guestAccountId, status: reservation.status })
		.from(reservation)
		.leftJoin(booking, and(eq(booking.id, reservation.bookingId), eq(booking.propertyId, propertyId)))
		.leftJoin(
			folio,
			and(eq(folio.reservationId, reservation.id), eq(folio.propertyId, propertyId), eq(folio.status, 'OPEN'), ne(folio.balanceCents, 0))
		)
		.where(and(reservationsOf(db, propertyId, ids), or(inArray(reservation.status, [...LIVE_STATUSES]), isNotNull(folio.id))));
	const blocking = rows.map((r) => ({ ...r, live: (LIVE_STATUSES as readonly ReservationStatus[]).includes(r.status) }));
	return {
		guests: reasonsFor(ids.guestIds, blocking.map((r) => ({ id: r.guestId, live: r.live }))).map(({ id, reason }) => ({ guestId: id, reason })),
		accounts: reasonsFor(ids.accountIds, blocking.map((r) => ({ id: r.accountId, live: r.live }))).map(({ id, reason }) => ({
			accountId: id,
			reason
		}))
	};
}

/** Blocks new bookings and sign-ins of the accounts until commit. Returns the ids that still exist. */
export async function lockAccounts(tx: Tx, propertyId: string, accountIds: string[]): Promise<string[]> {
	const rows = await tx
		.select({ id: guestAccount.id })
		.from(guestAccount)
		.where(and(eq(guestAccount.propertyId, propertyId), inArray(guestAccount.id, accountIds)))
		.orderBy(asc(guestAccount.id))
		.for('update');
	return rows.map((r) => r.id);
}

/**
 * Locks every stay and folio that could block, then decides. Call after `lockAccounts`.
 * Guests of the accounts' bookings can block an account but are never made eligible.
 */
export async function lockErasable(
	tx: Tx,
	propertyId: string,
	ids: ErasureIds
): Promise<{ eligible: string[]; blockedGuests: Blockers['guests']; blockedAccounts: Blockers['accounts'] }> {
	const stays = await tx
		.select({ id: reservation.id })
		.from(reservation)
		.where(reservationsOf(tx, propertyId, ids))
		.orderBy(asc(reservation.id))
		.for('no key update'); // as in lockReservation
	for (const stay of stays) await lockReservationFolios(tx, stay.id);

	const blockers = await findBlockers(tx, propertyId, ids);
	const blocked = new Set(blockers.guests.map((g) => g.guestId));
	return {
		eligible: ids.guestIds.filter((id) => !blocked.has(id)),
		blockedGuests: blockers.guests,
		blockedAccounts: blockers.accounts
	};
}

/**
 * Strips personal data from the guests, their bookings, stays and folios without an invoice number.
 * Invoiced folios, amounts, dates and references stay. Counts only rows that changed.
 * Caller must have cleared the ids through `lockErasable`.
 */
export async function anonymiseGuests(
	tx: Tx,
	propertyId: string,
	guestIds: string[]
): Promise<{ guests: number; bookings: number; folios: number }> {
	const guests = await tx
		.update(guest)
		.set({
			firstName: ANONYMISED.firstName,
			lastName: ANONYMISED.lastName,
			email: null,
			phone: null,
			idDocumentType: null,
			idDocumentNumber: null,
			idDocumentLast4: null
		})
		.where(
			and(
				eq(guest.propertyId, propertyId),
				inArray(guest.id, guestIds),
				or(
					ne(guest.firstName, ANONYMISED.firstName),
					ne(guest.lastName, ANONYMISED.lastName),
					isNotNull(guest.email),
					isNotNull(guest.phone),
					isNotNull(guest.idDocumentType),
					isNotNull(guest.idDocumentNumber),
					isNotNull(guest.idDocumentLast4)
				)
			)
		)
		.returning({ id: guest.id });

	const bookings = await tx
		.update(booking)
		.set({ billingName: null, billingCompany: null, billingAddress: null, billingTaxId: null, guestAccountId: null })
		.where(
			and(
				eq(booking.propertyId, propertyId),
				inArray(booking.guestId, guestIds),
				or(
					isNotNull(booking.billingName),
					isNotNull(booking.billingCompany),
					isNotNull(booking.billingAddress),
					isNotNull(booking.billingTaxId),
					isNotNull(booking.guestAccountId)
				)
			)
		)
		.returning({ id: booking.id });

	await tx
		.update(reservation)
		.set({ notes: null })
		.where(and(eq(reservation.propertyId, propertyId), inArray(reservation.guestId, guestIds), isNotNull(reservation.notes)));

	const payerName = `${ANONYMISED.firstName} ${ANONYMISED.lastName}`;
	const theirStays = tx
		.select({ id: reservation.id })
		.from(reservation)
		.where(and(eq(reservation.propertyId, propertyId), inArray(reservation.guestId, guestIds)));
	const folios = await tx
		.update(folio)
		.set({ payerName, companyName: null, taxId: null, billingAddress: null })
		.where(
			and(
				eq(folio.propertyId, propertyId),
				inArray(folio.reservationId, theirStays),
				isNull(folio.invoiceNumber),
				or(ne(folio.payerName, payerName), isNotNull(folio.companyName), isNotNull(folio.taxId), isNotNull(folio.billingAddress))
			)
		)
		.returning({ id: folio.id });

	return { guests: guests.length, bookings: bookings.length, folios: folios.length };
}

/** Unlinks every booking of the accounts, then deletes them; sessions and tokens cascade. */
export async function deleteGuestAccounts(tx: Tx, propertyId: string, accountIds: string[]): Promise<number> {
	await tx
		.update(booking)
		.set({ guestAccountId: null })
		.where(and(eq(booking.propertyId, propertyId), inArray(booking.guestAccountId, accountIds)));
	const rows = await tx
		.delete(guestAccount)
		.where(and(eq(guestAccount.propertyId, propertyId), inArray(guestAccount.id, accountIds)))
		.returning({ id: guestAccount.id });
	return rows.length;
}
