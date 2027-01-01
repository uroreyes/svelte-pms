import { and, eq } from 'drizzle-orm';
import type { PhotoType } from '$lib/shared/domain/photo';
import { banner, property } from '$lib/server/db/schema';
import { notFound } from '$lib/server/cqrs/errors';
import type { PublicQueryHandler } from '$lib/server/cqrs/execute';
import type { GetBannerImage } from './contract';

export const getBannerImage: PublicQueryHandler<typeof GetBannerImage> = async (input, { db }) => {
	const [row] = await db
		.select({ contentType: banner.contentType, bytes: banner.bytes })
		.from(banner)
		.innerJoin(property, eq(property.id, banner.propertyId))
		.where(and(eq(property.slug, input.property), eq(banner.imageId, input.id)))
		.limit(1);
	if (!row?.bytes) throw notFound('Image');
	// CHECK banner_type_ck limits the column to PhotoType.
	return { contentType: row.contentType as PhotoType, bytes: row.bytes };
};
