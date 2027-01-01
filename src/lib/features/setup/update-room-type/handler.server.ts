import { and, asc, eq, gt } from 'drizzle-orm';
import { ratePlan, roomType } from '$lib/server/db/schema';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import { conflict, notFound } from '$lib/server/cqrs/errors';
import type { UpdateRoomType } from './contract';

/** Writes only what was sent: the content fields and the guest limits are saved independently. */
export const updateRoomType: CommandHandler<typeof UpdateRoomType> = async (input, { db, actor }) => {
	const ofProperty = and(eq(roomType.id, input.roomTypeId), eq(roomType.propertyId, actor.propertyId));
	let limits: Partial<typeof roomType.$inferInsert> = {};
	if (input.occupancy) {
		// Conflicts with the FOR SHARE in upsertRatePlan, so no plan can slip above the new maximum.
		const [type] = await db.select({ baseOccupancy: roomType.baseOccupancy }).from(roomType).where(ofProperty).for('no key update');
		if (!type) throw notFound('Room type');
		const { maxOccupancy, maxAdults, maxChildren } = input.occupancy;
		const above = await db
			.select({ name: ratePlan.name, included: ratePlan.includedOccupancy })
			.from(ratePlan)
			.where(
				and(
					eq(ratePlan.propertyId, actor.propertyId),
					eq(ratePlan.roomTypeId, input.roomTypeId),
					eq(ratePlan.active, true),
					gt(ratePlan.includedOccupancy, maxOccupancy)
				)
			)
			.orderBy(asc(ratePlan.name));
		if (above.length > 0) {
			throw conflict(`Lower the included guests of these rate plans first: ${above.map((p) => `${p.name} (${p.included})`).join(', ')}`);
		}
		limits = { maxOccupancy, maxAdults, maxChildren, baseOccupancy: Math.min(type.baseOccupancy, maxOccupancy) };
	}
	const [row] = await db
		.update(roomType)
		.set({ description: input.description, bedType: input.bedType, sizeSqm: input.sizeSqm, ...limits })
		.where(ofProperty)
		.returning({ id: roomType.id });
	if (!row) throw notFound('Room type');
	return { roomTypeId: row.id };
};
