import { publicQuery } from '$lib/server/cqrs/endpoint';
import { GetHotel } from '$lib/features/booking-engine/get-hotel/contract';
import { getHotel } from '$lib/features/booking-engine/get-hotel/handler.server';

export const GET = publicQuery(GetHotel, getHotel, { rate: { limit: 60, windowMs: 60_000 } });
