import { and, eq } from 'drizzle-orm';
import type { PhotoType } from '$lib/shared/domain/photo';
import { photo, property } from '$lib/server/db/schema';
import { notFound } from '$lib/server/cqrs/errors';
import type { PublicQueryHandler } from '$lib/server/cqrs/execute';
import type { GetPhoto } from './contract';

export const getPhoto: PublicQueryHandler<typeof GetPhoto> = async (input, { db }) => {
	const [row] = await db
		.select({ contentType: photo.contentType, bytes: photo.bytes })
		.from(photo)
		.innerJoin(property, eq(property.id, photo.propertyId))
		.where(and(eq(property.slug, input.property), eq(photo.id, input.id)))
		.limit(1);
	if (!row) throw notFound('Photo');
	// CHECK photo_type_ck limits the column to PhotoType.
	return { contentType: row.contentType as PhotoType, bytes: row.bytes };
};
