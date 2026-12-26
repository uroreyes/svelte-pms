import { GetHotel } from '$lib/features/booking-engine/get-hotel/contract';
import { askOrThrow } from '$lib/shared/cqrs/client';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ data, params, fetch }) => ({
	...data,
	slug: params.property,
	hotel: await askOrThrow(GetHotel, { property: params.property }, fetch)
});
