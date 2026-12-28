import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import { booking, guest, guestAccount, reservation } from '$lib/server/db/schema';
import { findBlockers, matchGuests } from '$lib/server/domain/guest-erasure';
import type { QueryHandler } from '$lib/server/cqrs/execute';
import type { GetErasePreview } from './contract';

/** Exactly what `guests.erase` would touch, for staff to confirm. Read-only; no contact or ID data. */
export const getErasePreview: QueryHandler<typeof GetErasePreview> = async ({ reservationId }, { db, actor }) => {
	const { guestIds, accountIds } = await matchGuests(db, actor.propertyId, reservationId);
	const blockers = await findBlockers(db, actor.propertyId, { guestIds, accountIds });
	const reasons = [...blockers.guests, ...blockers.accounts].map((b) => b.reason);

	const stayColumns = {
		confirmationCode: reservation.confirmationCode,
		checkIn: reservation.checkIn,
		checkOut: reservation.checkOut,
		status: reservation.status
	};

	const stays = await db
		.select({ ...stayColumns, guestId: reservation.guestId, firstName: guest.firstName, lastName: guest.lastName })
		.from(reservation)
		.innerJoin(guest, and(eq(guest.id, reservation.guestId), eq(guest.propertyId, actor.propertyId)))
		.where(and(eq(reservation.propertyId, actor.propertyId), inArray(reservation.guestId, guestIds)))
		.orderBy(asc(reservation.checkIn), asc(reservation.confirmationCode));

	const otherAccountStays = await db
		.select(stayColumns)
		.from(reservation)
		.innerJoin(booking, and(eq(booking.id, reservation.bookingId), eq(booking.propertyId, actor.propertyId)))
		.where(
			and(
				eq(reservation.propertyId, actor.propertyId),
				inArray(booking.guestAccountId, accountIds),
				notInArray(reservation.guestId, guestIds)
			)
		)
		.orderBy(asc(reservation.checkIn), asc(reservation.confirmationCode));

	const [kept] = await db
		.select({ id: booking.id })
		.from(booking)
		.innerJoin(guestAccount, and(eq(guestAccount.id, booking.guestAccountId), eq(guestAccount.propertyId, actor.propertyId)))
		.where(and(eq(booking.propertyId, actor.propertyId), inArray(booking.guestId, guestIds), notInArray(guestAccount.id, accountIds)))
		.limit(1);

	return {
		guestIds,
		accountIds,
		stays: stays.map(({ firstName, lastName, ...stay }) => ({ ...stay, guestName: `${lastName}, ${firstName}` })),
		otherAccountStays,
		keptAccount: kept !== undefined,
		blocked: reasons.includes('LIVE_STAY') ? 'LIVE_STAY' : reasons.length > 0 ? 'OPEN_BALANCE' : null
	};
};
