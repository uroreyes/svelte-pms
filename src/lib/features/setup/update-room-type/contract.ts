import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';

export const UpdateRoomType = command<{ roomTypeId: string }>()({
	name: 'setup.updateRoomType',
	path: '/api/setup/room-types/update',
	permission: 'setup.manage',
	input: z.object({
		roomTypeId: id,
		description: z.string().trim().max(1000),
		bedType: z.string().trim().max(60),
		sizeSqm: z.number().int().min(1).max(1000).nullable()
	})
});
