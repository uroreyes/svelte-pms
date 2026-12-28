import { and, eq, ne } from 'drizzle-orm';
import { splitByWeight } from '$lib/shared/domain/folio';
import { formatMoney } from '$lib/shared/domain/money';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import { conflict, forbidden, notFound } from '$lib/server/cqrs/errors';
import { PG, pgConstraintName, pgErrorCode } from '$lib/server/db/pg-errors';
import { booking } from '$lib/server/db/schema';
import { appendPayment, ensurePrimaryFolio, lockReservationFolios } from '$lib/server/domain/folio';
import { loadProperty } from '$lib/server/domain/property';
import { confirmReservation, lockPendingRooms } from '$lib/server/domain/reservations';
import type { ConfirmTransfer } from './contract';

/**
 * Front desk has seen the money: every PENDING room of the booking gets its share
 * on its primary folio and becomes CONFIRMED. Inventory was consumed at booking time.
 */
export const confirmTransfer: CommandHandler<typeof ConfirmTransfer> = async (input, { db, actor, permissions }) => {
	if (!permissions.has('reservations.manage')) throw forbidden();

	const { bookingId, rooms } = await lockPendingRooms(db, actor.propertyId, input.reservationId);

	const totals = rooms.map((r) => r.quotedTotalCents);
	const total = totals.reduce((sum, cents) => sum + cents, 0);
	if (input.amountCents > total) {
		const p = await loadProperty(db, actor.propertyId);
		throw conflict(`Amount is more than the booking total (${formatMoney(total, p.currency)})`);
	}

	const [used] = await db
		.select({ code: booking.confirmationCode })
		.from(booking)
		.where(and(eq(booking.propertyId, actor.propertyId), eq(booking.transferReference, input.referenceNo), ne(booking.id, bookingId)))
		.limit(1);
	if (used) throw conflict(`That transaction code is already recorded on booking ${used.code}`);

	try {
		await db
			.update(booking)
			.set({ transferReference: input.referenceNo })
			.where(and(eq(booking.id, bookingId), eq(booking.propertyId, actor.propertyId)));
	} catch (e) {
		// Lost the race for the code. The transaction is aborted: no further queries.
		if (pgErrorCode(e) === PG.UNIQUE_VIOLATION && pgConstraintName(e) === 'booking_transfer_reference_uq') {
			throw conflict('That transaction code is already recorded on another booking');
		}
		throw e;
	}

	const shares = splitByWeight(input.amountCents, totals);
	for (const [index, room] of rooms.entries()) {
		const folioId = await ensurePrimaryFolio(db, room);
		const primary = (await lockReservationFolios(db, room.id)).find((f) => f.id === folioId);
		if (!primary) throw notFound('Folio');
		const share = shares[index] ?? 0;
		if (share > 0) {
			// A credit balance until the nights post is expected, so no balance check here.
			await appendPayment(db, primary, {
				method: 'TRANSFER',
				kind: 'PAYMENT',
				amountCents: share,
				referenceNo: input.referenceNo,
				staffUserId: actor.userId
			});
		}
		await confirmReservation(db, room);
	}

	return { reservationId: input.reservationId, confirmedRooms: rooms.length };
};
