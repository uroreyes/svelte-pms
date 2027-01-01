import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import { shortText } from '$lib/shared/cqrs/schemas';
import type { ReservationStatus, TransferChannel } from '$lib/shared/domain/enums';
import type { NightRate } from '$lib/shared/domain/money';

export interface BookingConfirmationView {
	propertyName: string;
	currency: string;
	confirmationCode: string;
	guestName: string;
	checkIn: string;
	checkOut: string;
	totalCents: number;
	rooms: {
		confirmationCode: string;
		roomTypeName: string;
		ratePlanName: string;
		adults: number;
		children: number;
		status: ReservationStatus;
		totalCents: number;
		nights: NightRate[];
	}[];
	/** Set while a room of an online transfer booking awaits front-desk confirmation. */
	payment: {
		/** The booking's code, also when the lookup used a room code. */
		bookingCode: string;
		channel: TransferChannel;
		/** Hotel payment inbox; '' when it has been cleared. */
		email: string;
		qrId: string | null;
		details: string | null;
		/** Deposit for the whole booking. */
		depositDueCents: number;
	} | null;
}

export const GetConfirmation = query<BookingConfirmationView>()({
	name: 'bookingEngine.confirmation',
	path: '/api/public/confirmation',
	permission: 'public',
	/** Booking or room code AND last name — prevents enumeration by code alone. */
	input: z.object({ property: z.string().regex(/^[a-z0-9-]{1,60}$/), code: z.string().regex(/^[A-Z0-9]{6,12}$/), lastName: shortText(60) })
});
