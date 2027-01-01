import { asc, desc, eq } from 'drizzle-orm';
import { catalogItem, paymentQr, banner, photo, ratePlan, roomType, roomUnit, taxRule } from '$lib/server/db/schema';
import type { QueryHandler } from '$lib/server/cqrs/execute';
import { loadProperty } from '$lib/server/domain/property';
import type { ChargeCategory, TransferChannel } from '$lib/shared/domain/enums';
import { EMPTY_BANNER } from '$lib/shared/domain/banner';
import type { GetSetup } from './contract';

export const getSetup: QueryHandler<typeof GetSetup> = async (_input, { db, actor }) => {
	const [p, types, units, catalog, plans, taxes, photos, qrs, [ban]] = await Promise.all([
		loadProperty(db, actor.propertyId),
		db.select().from(roomType).where(eq(roomType.propertyId, actor.propertyId)).orderBy(asc(roomType.name)),
		db.select().from(roomUnit).where(eq(roomUnit.propertyId, actor.propertyId)).orderBy(asc(roomUnit.roomNumber)),
		db.select().from(catalogItem).where(eq(catalogItem.propertyId, actor.propertyId)).orderBy(asc(catalogItem.category), asc(catalogItem.name)),
		db.select().from(ratePlan).where(eq(ratePlan.propertyId, actor.propertyId)).orderBy(desc(ratePlan.isDefault), asc(ratePlan.name)),
		db.select().from(taxRule).where(eq(taxRule.propertyId, actor.propertyId)).orderBy(asc(taxRule.sortOrder), asc(taxRule.createdAt)),
		// Never select photo.bytes here.
		db
			.select({ id: photo.id, alt: photo.alt, roomTypeId: photo.roomTypeId })
			.from(photo)
			.where(eq(photo.propertyId, actor.propertyId))
			.orderBy(asc(photo.sortOrder), asc(photo.createdAt)),
		// Never select paymentQr.bytes here.
		db.select({ id: paymentQr.id, channel: paymentQr.channel }).from(paymentQr).where(eq(paymentQr.propertyId, actor.propertyId)),
		// Never select banner.bytes here.
		db
			.select({ enabled: banner.enabled, headline: banner.headline, body: banner.body, buttonLabel: banner.buttonLabel, imageId: banner.imageId })
			.from(banner)
			.where(eq(banner.propertyId, actor.propertyId))
	]);
	const gallery = (roomTypeId: string | null) => photos.filter((ph) => ph.roomTypeId === roomTypeId).map(({ id, alt }) => ({ id, alt }));
	const qrId = (channel: TransferChannel) => qrs.find((q) => q.channel === channel)?.id ?? null;
	return {
		property: {
			id: p.id,
			slug: p.slug,
			name: p.name,
			address: p.address,
			currency: p.currency,
			timezone: p.timezone,
			roomPostingMode: p.roomPostingMode,
			bankTransferDetails: p.bankTransferDetails,
			paymentEmail: p.paymentEmail,
			paymentQrs: { GCASH: qrId('GCASH'), BANK: qrId('BANK') },
			description: p.description,
			facilities: p.facilities,
			checkInTime: p.checkInTime,
			checkOutTime: p.checkOutTime,
			importantInfo: p.importantInfo,
			childPolicy: p.childPolicy,
			extraBedPolicy: p.extraBedPolicy,
			petPolicy: p.petPolicy,
			bookingTerms: p.bookingTerms,
			holdMinutes: p.holdMinutes,
			photos: gallery(null),
			banner: ban ?? EMPTY_BANNER
		},
		roomTypes: types.map((t) => ({
			id: t.id,
			name: t.name,
			baseRateCents: t.baseRateCents,
			baseOccupancy: t.baseOccupancy,
			maxOccupancy: t.maxOccupancy,
			maxAdults: t.maxAdults,
			maxChildren: t.maxChildren,
			amenities: t.amenities,
			description: t.description,
			bedType: t.bedType,
			sizeSqm: t.sizeSqm,
			photos: gallery(t.id),
			units: units
				.filter((u) => u.roomTypeId === t.id)
				.map((u) => ({ id: u.id, roomNumber: u.roomNumber, floor: u.floor, housekeepingStatus: u.housekeepingStatus })),
			ratePlans: plans
				.filter((rp) => rp.roomTypeId === t.id)
				.map(({ propertyId: _p, createdAt: _c, ...rp }) => rp)
		})),
		taxRules: taxes.map((r) => ({ id: r.id, name: r.name, kind: r.kind, rateBp: r.rateBp, amountCents: r.amountCents, appliesTo: r.appliesTo, inclusive: r.inclusive, sortOrder: r.sortOrder, active: r.active })),
		catalog: catalog.map((c) => ({
			id: c.id,
			category: c.category as ChargeCategory,
			name: c.name,
			unitPriceCents: c.unitPriceCents,
			taxable: c.taxable,
			active: c.active
		}))
	};
};
