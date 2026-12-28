import { and, eq } from 'drizzle-orm';
import { booking, reservation } from '$lib/server/db/schema';
import type { QueryHandler } from '$lib/server/cqrs/execute';
import type { GetPendingPayments } from './contract';

export const getPendingPayments: QueryHandler<typeof GetPendingPayments> = async (_input, { db, actor }) => {
	const rows = await db
		.select({ bookingId: booking.id, bookedAt: booking.createdAt })
		.from(reservation)
		.innerJoin(booking, eq(booking.id, reservation.bookingId))
		.where(and(eq(reservation.propertyId, actor.propertyId), eq(booking.propertyId, actor.propertyId), eq(reservation.status, 'PENDING')));

	const bookings = new Map<string, Date>();
	for (const row of rows) bookings.set(row.bookingId, row.bookedAt);
	const latest = [...bookings.values()].reduce<Date | null>((max, at) => (max === null || at > max ? at : max), null);

	return {
		count: bookings.size,
		latestBookedAt: latest?.toISOString() ?? null
	};
};
