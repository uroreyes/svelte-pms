import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import type { BannerContent } from '$lib/shared/domain/banner';
import type { PhotoRef } from '$lib/shared/domain/photo';

export interface HotelView {
	/** Business date in the property timezone. */
	today: string;
	property: {
		name: string;
		address: string;
		currency: string;
		description: string;
		facilities: string[];
		checkInTime: string;
		checkOutTime: string;
		importantInfo: string;
		childPolicy: string;
		extraBedPolicy: string;
		petPolicy: string;
		bookingTerms: string;
	};
	/** Null unless Setup has it switched on. */
	banner: BannerContent | null;
	/** Hotel gallery; room photos are on their room type. */
	photos: PhotoRef[];
	roomTypes: {
		id: string;
		name: string;
		description: string;
		bedType: string;
		sizeSqm: number | null;
		maxOccupancy: number;
		maxAdults: number | null;
		maxChildren: number | null;
		amenities: string[];
		photos: PhotoRef[];
	}[];
}

export const GetHotel = query<HotelView>()({
	name: 'bookingEngine.hotel',
	path: '/api/public/hotel',
	permission: 'public',
	input: z.object({ property: z.string().regex(/^[a-z0-9-]{1,60}$/) })
});
