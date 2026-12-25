import { and, eq } from 'drizzle-orm';
import { roomType } from '$lib/server/db/schema';
import { notFound } from '$lib/server/cqrs/errors';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import type { UpdateRoomType } from './contract';

export const updateRoomType: CommandHandler<typeof UpdateRoomType> = async (input, { db, actor }) => {
	const [row] = await db
		.update(roomType)
		.set({ description: input.description, bedType: input.bedType, sizeSqm: input.sizeSqm })
		.where(and(eq(roomType.id, input.roomTypeId), eq(roomType.propertyId, actor.propertyId)))
		.returning({ id: roomType.id });
	if (!row) throw notFound('Room type');
	return { roomTypeId: row.id };
};
