import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';

export const UpdatePhoto = command<{ photoId: string }>()({
	name: 'setup.updatePhoto',
	path: '/api/setup/photos/update',
	permission: 'setup.manage',
	idempotent: true,
	input: z.object({
		photoId: id,
		/** Omitted = keep, '' = clear. */
		alt: z.string().trim().max(160).optional(),
		move: z.enum(['earlier', 'later']).optional()
	})
});
