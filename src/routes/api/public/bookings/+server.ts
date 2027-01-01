import type { RequestHandler } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { publicCommand } from '$lib/server/cqrs/endpoint';
import { getDb } from '$lib/server/db';
import { guestMail } from '$lib/server/config';
import { sendBookingReceived } from '$lib/server/notifications/booking-mail';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { createBooking, makeCreateBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { localBookingLimit } from '$lib/features/booking-engine/create-booking/local-limit';

const endpoint = (handler: typeof createBooking): RequestHandler =>
	publicCommand(CreateBooking, handler, {
		rate: { limit: 5, windowMs: 60_000 },
		after: ({ confirmationCode }) => {
			const mail = guestMail();
			return mail ? sendBookingReceived(getDb(), confirmationCode, mail) : undefined;
		}
	});

export const POST: RequestHandler = (event) => {
	const limit = localBookingLimit(env.LOCAL_BOOKING_LIMIT, event.url.hostname);
	return endpoint(limit === null ? createBooking : makeCreateBooking(limit))(event);
};
