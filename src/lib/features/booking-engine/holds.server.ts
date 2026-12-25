import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '$lib/server/db/client';
import { bookingHold } from '$lib/server/db/schema';
import type { CreatedBooking } from './create-booking/contract';

export interface LockedHold {
	id: string;
	/** Not expired, by the DB clock. */
	active: boolean;
	/** Ack of the booking made with this hold, if any. */
	result: CreatedBooking | null;
	requestHash: string | null;
}

/** Lock a hold row (scoped to the property). Lock order: hold → inventory. */
export async function lockHold(tx: Tx, propertyId: string, holdId: string): Promise<LockedHold | null> {
	const [row] = await tx
		.select({
			id: bookingHold.id,
			active: sql<boolean>`${bookingHold.expiresAt} > now()`,
			result: bookingHold.result,
			requestHash: bookingHold.requestHash
		})
		.from(bookingHold)
		.where(and(eq(bookingHold.id, holdId), eq(bookingHold.propertyId, propertyId)))
		.for('update');
	return row ? { ...row, result: row.result as CreatedBooking | null } : null;
}
