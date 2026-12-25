import { and, asc, eq, isNull } from 'drizzle-orm';
import { notFound } from '$lib/server/cqrs/errors';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import { photo, property } from '$lib/server/db/schema';
import type { UpdatePhoto } from './contract';

export const updatePhoto: CommandHandler<typeof UpdatePhoto> = async (input, { db, actor }) => {
	// Serialises gallery count and order across concurrent photo commands.
	await db.select({ id: property.id }).from(property).where(eq(property.id, actor.propertyId)).for('no key update');

	const scoped = (photoId: string) => and(eq(photo.id, photoId), eq(photo.propertyId, actor.propertyId));
	const [target] = await db.select({ id: photo.id, roomTypeId: photo.roomTypeId }).from(photo).where(scoped(input.photoId));
	if (!target) throw notFound('Photo');

	if (input.alt !== undefined) await db.update(photo).set({ alt: input.alt }).where(scoped(target.id));

	if (input.move) {
		const gallery = await db
			.select({ id: photo.id })
			.from(photo)
			.where(and(eq(photo.propertyId, actor.propertyId), target.roomTypeId ? eq(photo.roomTypeId, target.roomTypeId) : isNull(photo.roomTypeId)))
			.orderBy(asc(photo.sortOrder), asc(photo.createdAt));
		const ids = gallery.map((p) => p.id);
		const from = ids.indexOf(target.id);
		const to = input.move === 'earlier' ? from - 1 : from + 1;
		if (to >= 0 && to < ids.length) {
			ids.splice(from, 1);
			ids.splice(to, 0, target.id);
			for (const [sortOrder, photoId] of ids.entries()) await db.update(photo).set({ sortOrder }).where(scoped(photoId));
		}
	}
	return { photoId: target.id };
};
