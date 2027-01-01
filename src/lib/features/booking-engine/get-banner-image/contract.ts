import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';
import type { PhotoType } from '$lib/shared/domain/photo';

/** Served as raw bytes by `publicFile`; build the URL with `bannerImagePath()`. */
export const GetBannerImage = query<{ contentType: PhotoType; bytes: Uint8Array }>()({
	name: 'bookingEngine.bannerImage',
	path: '/api/public/banner',
	permission: 'public',
	input: z.object({ property: z.string().regex(/^[a-z0-9-]{1,60}$/), id })
});
