import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';

export const UpdateRoomType = command<{ roomTypeId: string }>()({
	name: 'setup.updateRoomType',
	path: '/api/setup/room-types/update',
	permission: 'setup.manage',
	input: z
		.object({
			roomTypeId: id,
			description: z.string().trim().max(1000).optional(),
			bedType: z.string().trim().max(60).optional(),
			sizeSqm: z.number().int().min(1).max(1000).nullable().optional(),
			occupancy: z
				.object({
					maxOccupancy: z.number().int().min(1).max(20),
					/** Null = no separate limit beyond maxOccupancy. */
					maxAdults: z.number().int().min(1).max(20).nullable(),
					maxChildren: z.number().int().min(0).max(20).nullable()
				})
				.refine((v) => v.maxAdults === null || v.maxAdults <= v.maxOccupancy, { message: 'A limit cannot be more than the maximum', path: ['maxAdults'] })
				.refine((v) => v.maxChildren === null || v.maxChildren <= v.maxOccupancy, { message: 'A limit cannot be more than the maximum', path: ['maxChildren'] })
				.optional()
		})
		.refine((v) => [v.description, v.bedType, v.sizeSqm, v.occupancy].some((field) => field !== undefined), { message: 'Nothing to change' })
});
