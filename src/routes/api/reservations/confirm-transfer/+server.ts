import { staffCommand } from '$lib/server/cqrs/endpoint';
import { getDb } from '$lib/server/db';
import { guestMail } from '$lib/server/config';
import { sendTransferOutcome } from '$lib/server/notifications/booking-mail';
import { ConfirmTransfer } from '$lib/features/reservations/confirm-transfer/contract';
import { confirmTransfer } from '$lib/features/reservations/confirm-transfer/handler.server';

export const POST = staffCommand(ConfirmTransfer, confirmTransfer, {
	after: ({ reservationId }) => {
		const mail = guestMail();
		return mail ? sendTransferOutcome(getDb(), reservationId, 'CONFIRMED', mail) : undefined;
	}
});
