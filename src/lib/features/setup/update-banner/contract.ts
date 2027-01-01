import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { MAX_PHOTO_BASE64 } from '$lib/shared/domain/photo';

export const UpdateBanner = command<{ propertyId: string }>()({
	name: 'setup.updateBanner',
	path: '/api/setup/banner',
	permission: 'setup.manage',
	idempotent: true,
	input: z.object({
		enabled: z.boolean(),
		headline: z.string().trim().max(80),
		body: z.string().trim().max(240),
		buttonLabel: z.string().trim().max(30),
		/** A new image, base64 without a data: prefix. Leave out to keep the current one. */
		imageData: z.base64().min(1).max(MAX_PHOTO_BASE64).optional(),
		removeImage: z.boolean().default(false)
	})
});
