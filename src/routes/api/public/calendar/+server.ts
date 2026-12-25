import { publicQuery } from '$lib/server/cqrs/endpoint';
import { GetBookingCalendar } from '$lib/features/booking-engine/get-calendar/contract';
import { getBookingCalendar } from '$lib/features/booking-engine/get-calendar/handler.server';

export const GET = publicQuery(GetBookingCalendar, getBookingCalendar, { rate: { limit: 60, windowMs: 60_000 } });
