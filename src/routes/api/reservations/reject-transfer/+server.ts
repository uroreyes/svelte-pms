import { staffCommand } from '$lib/server/cqrs/endpoint';
import { getDb } from '$lib/server/db';
import { guestMail } from '$lib/server/config';
import { sendTransferOutcome } from '$lib/server/notifications/booking-mail';
import { RejectTransfer } from '$lib/features/reservations/reject-transfer/contract';
import { rejectTransfer } from '$lib/features/reservations/reject-transfer/handler.server';

export const POST = staffCommand(RejectTransfer, rejectTransfer, {
	after: ({ reservationId }) => {
		const mail = guestMail();
		return mail ? sendTransferOutcome(getDb(), reservationId, 'REJECTED', mail) : undefined;
	}
});
