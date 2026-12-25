import { and, eq, isNull } from 'drizzle-orm';
import { conflict, invalid, notFound } from '$lib/server/cqrs/errors';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import { pgErrorCode } from '$lib/server/db/pg-errors';
import { photo, property, roomType } from '$lib/server/db/schema';
import { MAX_GALLERY_PHOTOS, sniffImageType } from '$lib/shared/domain/photo';
import type { UploadPhoto } from './contract';

export const uploadPhoto: CommandHandler<typeof UploadPhoto> = async (input, { db, actor }) => {
	const bytes = Buffer.from(input.imageData, 'base64');
	const contentType = sniffImageType(bytes);
	if (!contentType) throw invalid('Only JPEG, PNG or WebP images are accepted');

	// Serialises gallery count and order across concurrent photo commands.
	await db.select({ id: property.id }).from(property).where(eq(property.id, actor.propertyId)).for('no key update');

	if (input.roomTypeId) {
		const [type] = await db
			.select({ id: roomType.id })
			.from(roomType)
			.where(and(eq(roomType.id, input.roomTypeId), eq(roomType.propertyId, actor.propertyId)));
		if (!type) throw notFound('Room type');
	}

	const gallery = await db
		.select({ sortOrder: photo.sortOrder })
		.from(photo)
		.where(and(eq(photo.propertyId, actor.propertyId), input.roomTypeId ? eq(photo.roomTypeId, input.roomTypeId) : isNull(photo.roomTypeId)));
	if (gallery.length >= MAX_GALLERY_PHOTOS) throw conflict(`A gallery holds at most ${MAX_GALLERY_PHOTOS} photos`);

	const sortOrder = Math.max(-1, ...gallery.map((p) => p.sortOrder)) + 1;
	try {
		const [row] = await db
			.insert(photo)
			.values({ propertyId: actor.propertyId, roomTypeId: input.roomTypeId, contentType, bytes, alt: input.alt, sortOrder })
			.returning({ id: photo.id });
		return { photoId: row!.id };
	} catch (e) {
		// A Drizzle error message echoes the params (the image bytes) into the server log.
		throw new Error(`photo insert failed (${pgErrorCode(e) ?? 'unknown'})`);
	}
};
