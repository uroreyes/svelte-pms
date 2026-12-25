import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import type { ReservationStatus } from '$lib/shared/domain/enums';

export interface MyBookings {
	currency: string;
	bookings: {
		confirmationCode: string;
		checkIn: string;
		checkOut: string;
		totalCents: number;
		rooms: { roomTypeName: string; status: ReservationStatus }[];
	}[];
}

/** Signed-in guest only: the caller's own bookings at this property (newest 20). */
export const GetMyBookings = query<MyBookings>()({
	name: 'bookingEngine.myBookings',
	path: '/api/public/my-bookings',
	permission: 'public',
	input: z.object({ property: z.string().regex(/^[a-z0-9-]{1,60}$/) })
});
