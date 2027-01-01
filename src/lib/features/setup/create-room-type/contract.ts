import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { cents, shortText } from '$lib/shared/cqrs/schemas';
import { OCCUPANCY_DEFAULTS } from '$lib/shared/domain/occupancy';

export const CreateRoomType = command<{ roomTypeId: string }>()({
	name: 'setup.createRoomType',
	path: '/api/setup/room-types',
	permission: 'setup.manage',
	input: z
		.object({
			name: shortText(60),
			baseRateCents: cents,
			/** Guests included in the base rate. */
			baseOccupancy: z.number().int().min(1).max(20).default(OCCUPANCY_DEFAULTS.included),
			maxOccupancy: z.number().int().min(1).max(20).default(OCCUPANCY_DEFAULTS.max),
			/** Null = no separate limit beyond maxOccupancy. */
			maxAdults: z.number().int().min(1).max(20).nullable().default(null),
			maxChildren: z.number().int().min(0).max(20).nullable().default(null),
			amenities: z.array(shortText(40)).max(30).default([])
		})
		.refine((v) => v.maxOccupancy >= v.baseOccupancy, { message: 'Included guests cannot be more than the maximum', path: ['baseOccupancy'] })
		.refine((v) => v.maxAdults === null || v.maxAdults <= v.maxOccupancy, { message: 'A limit cannot be more than the maximum', path: ['maxAdults'] })
		.refine((v) => v.maxChildren === null || v.maxChildren <= v.maxOccupancy, { message: 'A limit cannot be more than the maximum', path: ['maxChildren'] })
});
