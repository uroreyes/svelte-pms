import type { CommandHandler } from '$lib/server/cqrs/execute';
import { conflict, notFound } from '$lib/server/cqrs/errors';
import { cancelReservation, lockPendingRooms } from '$lib/server/domain/reservations';
import type { RejectTransfer } from './contract';

/** No transfer arrived: cancel every PENDING room of the booking and free its inventory. No folio, no money. */
export const rejectTransfer: CommandHandler<typeof RejectTransfer> = async ({ reservationId }, { db, actor, now }) => {
	const { rooms } = await lockPendingRooms(db, actor.propertyId, reservationId);

	// Inventory lock order: room type id first.
	const ordered = [...rooms].sort((a, b) => a.roomTypeId.localeCompare(b.roomTypeId) || a.id.localeCompare(b.id));
	for (const room of ordered) await cancelReservation(db, room, now, { allowPending: true });

	return { reservationId, cancelledRooms: rooms.length };
};
