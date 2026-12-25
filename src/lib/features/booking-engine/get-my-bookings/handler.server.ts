import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { booking, reservation, roomType } from '$lib/server/db/schema';
import type { PublicQueryHandler } from '$lib/server/cqrs/execute';
import { unauthenticated } from '$lib/server/cqrs/errors';
import { loadPropertyBySlug } from '$lib/server/domain/property';
import type { GetMyBookings } from './contract';

export const getMyBookings: PublicQueryHandler<typeof GetMyBookings> = async ({ property }, { db, account }) => {
	const p = await loadPropertyBySlug(db, property);
	if (account?.propertyId !== p.id) throw unauthenticated();
	const mine = await db
		.select({ id: booking.id, confirmationCode: booking.confirmationCode })
		.from(booking)
		.where(and(eq(booking.propertyId, p.id), eq(booking.guestAccountId, account.accountId)))
		.orderBy(desc(booking.createdAt))
		.limit(20);
	if (mine.length === 0) return { currency: p.currency, bookings: [] };
	const rows = await db
		.select({ r: reservation, typeName: roomType.name })
		.from(reservation)
		.innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
		.where(and(eq(reservation.propertyId, p.id), inArray(reservation.bookingId, mine.map((b) => b.id))))
		.orderBy(asc(reservation.createdAt));
	return {
		currency: p.currency,
		bookings: mine.flatMap((b) => {
			const own = rows.filter((x) => x.r.bookingId === b.id);
			if (own.length === 0) return [];
			return [
				{
					confirmationCode: b.confirmationCode,
					checkIn: own.map((x) => x.r.checkIn).reduce((m, d) => (d < m ? d : m)),
					checkOut: own.map((x) => x.r.checkOut).reduce((m, d) => (d > m ? d : m)),
					totalCents: own.reduce((s, x) => s + x.r.quotedTotalCents, 0),
					rooms: own.map((x) => ({ roomTypeName: x.typeName, status: x.r.status }))
				}
			];
		})
	};
};
