import { GetHotel } from '$lib/features/booking-engine/get-hotel/contract';
import { GetMyBookings } from '$lib/features/booking-engine/get-my-bookings/contract';
import { ask, askOrThrow } from '$lib/shared/cqrs/client';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ data, params, url, fetch, parent, depends }) => {
	depends('app:my-bookings');
	const property = params.property;
	const { account } = await parent();
	const [hotel, mine] = await Promise.all([
		askOrThrow(GetHotel, { property }, fetch),
		account ? ask(GetMyBookings, { property }, fetch) : null
	]);
	return {
		...data,
		slug: property,
		next: url.searchParams.get('next') === 'checkout' ? ('checkout' as const) : null,
		hotel,
		mine: mine?.ok ? mine.data : null
	};
};
