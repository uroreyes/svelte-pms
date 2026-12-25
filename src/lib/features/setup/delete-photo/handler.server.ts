import { and, eq } from 'drizzle-orm';
import { notFound } from '$lib/server/cqrs/errors';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import { photo, property } from '$lib/server/db/schema';
import type { DeletePhoto } from './contract';

export const deletePhoto: CommandHandler<typeof DeletePhoto> = async (input, { db, actor }) => {
	// Serialises gallery count and order across concurrent photo commands.
	await db.select({ id: property.id }).from(property).where(eq(property.id, actor.propertyId)).for('no key update');

	const [row] = await db
		.delete(photo)
		.where(and(eq(photo.id, input.photoId), eq(photo.propertyId, actor.propertyId)))
		.returning({ id: photo.id });
	if (!row) throw notFound('Photo');
	return { photoId: row.id };
};
