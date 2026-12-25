import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';

export const DeletePhoto = command<{ photoId: string }>()({
	name: 'setup.deletePhoto',
	path: '/api/setup/photos/delete',
	permission: 'setup.manage',
	input: z.object({ photoId: id })
});
