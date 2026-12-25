import { publicQuery } from '$lib/server/cqrs/endpoint';
import { GetMyBookings } from '$lib/features/booking-engine/get-my-bookings/contract';
import { getMyBookings } from '$lib/features/booking-engine/get-my-bookings/handler.server';

export const GET = publicQuery(GetMyBookings, getMyBookings, { rate: { limit: 30, windowMs: 60_000 } });
