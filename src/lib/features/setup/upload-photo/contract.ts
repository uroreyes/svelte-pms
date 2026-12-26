import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';
import { MAX_PHOTO_BASE64 } from '$lib/shared/domain/photo';

export const UploadPhoto = command<{ photoId: string }>()({
	name: 'setup.uploadPhoto',
	path: '/api/setup/photos',
	permission: 'setup.manage',
	idempotent: true,
	input: z.object({
		/** null = hotel gallery. */
		roomTypeId: id.nullable(),
		alt: z.string().trim().max(160).default(''),
		/** Base64 without a data: prefix. */
		imageData: z.base64().min(1).max(MAX_PHOTO_BASE64)
	})
});
