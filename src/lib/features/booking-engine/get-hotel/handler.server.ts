import { and, asc, eq } from 'drizzle-orm';
import type { PhotoRef } from '$lib/shared/domain/photo';
import { banner, photo, roomType } from '$lib/server/db/schema';
import type { PublicQueryHandler } from '$lib/server/cqrs/execute';
import { businessDate, loadPropertyBySlug } from '$lib/server/domain/property';
import type { GetHotel } from './contract';

export const getHotel: PublicQueryHandler<typeof GetHotel> = async (input, { db, now }) => {
	const p = await loadPropertyBySlug(db, input.property);
	const [types, photos, [shown]] = await Promise.all([
		db
			.select({
				id: roomType.id,
				name: roomType.name,
				description: roomType.description,
				bedType: roomType.bedType,
				sizeSqm: roomType.sizeSqm,
				maxOccupancy: roomType.maxOccupancy,
				maxAdults: roomType.maxAdults,
				maxChildren: roomType.maxChildren,
				amenities: roomType.amenities
			})
			.from(roomType)
			.where(eq(roomType.propertyId, p.id))
			.orderBy(asc(roomType.baseRateCents)),
		db
			.select({ id: photo.id, alt: photo.alt, roomTypeId: photo.roomTypeId })
			.from(photo)
			.where(eq(photo.propertyId, p.id))
			.orderBy(asc(photo.sortOrder), asc(photo.createdAt)),
		// Never select banner.bytes here.
		db
			.select({ headline: banner.headline, body: banner.body, buttonLabel: banner.buttonLabel, imageId: banner.imageId })
			.from(banner)
			.where(and(eq(banner.propertyId, p.id), eq(banner.enabled, true)))
	]);
	const gallery = (roomTypeId: string | null): PhotoRef[] => photos.filter((x) => x.roomTypeId === roomTypeId).map(({ id, alt }) => ({ id, alt }));

	return {
		today: businessDate(p, now),
		property: {
			name: p.name,
			address: p.address,
			currency: p.currency,
			description: p.description,
			facilities: p.facilities,
			checkInTime: p.checkInTime,
			checkOutTime: p.checkOutTime,
			importantInfo: p.importantInfo,
			childPolicy: p.childPolicy,
			extraBedPolicy: p.extraBedPolicy,
			petPolicy: p.petPolicy,
			bookingTerms: p.bookingTerms
		},
		banner: shown ?? null,
		photos: gallery(null),
		roomTypes: types.map((t) => ({ ...t, photos: gallery(t.id) }))
	};
};
