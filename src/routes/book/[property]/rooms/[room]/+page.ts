import { error } from '@sveltejs/kit';
import { GetHotel } from '$lib/features/booking-engine/get-hotel/contract';
import { findRoom } from '$lib/features/booking-engine/room';
import { askOrThrow } from '$lib/shared/cqrs/client';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params, fetch }) => {
	const hotel = await askOrThrow(GetHotel, { property: params.property }, fetch);
	const room = findRoom(hotel.roomTypes, params.room);
	if (!room) error(404, 'Room not found');
	return { slug: params.property, hotel, room };
};
