import { publicCommand } from '$lib/server/cqrs/endpoint';
import { getDb } from '$lib/server/db';
import { guestMail } from '$lib/server/config';
import { sendBookingReceived } from '$lib/server/notifications/booking-mail';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking } from '$lib/features/booking-engine/create-booking/handler.server';

export const POST = publicCommand(CreateBooking, createBooking, {
	rate: { limit: 5, windowMs: 60_000 },
	after: ({ confirmationCode }) => {
		const mail = guestMail();
		return mail ? sendBookingReceived(getDb(), confirmationCode, mail) : undefined;
	}
});
