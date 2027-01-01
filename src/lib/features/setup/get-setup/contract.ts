import type { BannerContent } from '$lib/shared/domain/banner';
import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import type { ChargeCategory, HousekeepingStatus, RateAdjustment, RoomPostingMode, TaxKind, TaxScope, TransferChannel } from '$lib/shared/domain/enums';
import type { PhotoRef } from '$lib/shared/domain/photo';

export interface SetupView {
	property: {
		id: string;
		slug: string;
		name: string;
		address: string;
		currency: string;
		timezone: string;
		roomPostingMode: RoomPostingMode;
		bankTransferDetails: string;
		paymentEmail: string;
		/** QR id per transfer channel; null = none uploaded. */
		paymentQrs: Record<TransferChannel, string | null>;
		description: string;
		facilities: string[];
		checkInTime: string;
		checkOutTime: string;
		importantInfo: string;
		childPolicy: string;
		extraBedPolicy: string;
		petPolicy: string;
		bookingTerms: string;
		holdMinutes: number;
		/** Hotel gallery, in display order. */
		banner: BannerContent & { enabled: boolean };
		photos: PhotoRef[];
	};
	roomTypes: {
		id: string;
		name: string;
		baseRateCents: number;
		baseOccupancy: number;
		maxOccupancy: number;
		/** Null = no separate limit beyond maxOccupancy. */
		maxAdults: number | null;
		maxChildren: number | null;
		amenities: string[];
		description: string;
		bedType: string;
		sizeSqm: number | null;
		photos: PhotoRef[];
		units: { id: string; roomNumber: string; floor: number; housekeepingStatus: HousekeepingStatus }[];
		ratePlans: RatePlanView[];
	}[];
	taxRules: { id: string; name: string; kind: TaxKind; rateBp: number; amountCents: number; appliesTo: TaxScope; inclusive: boolean; sortOrder: number; active: boolean }[];
	catalog: { id: string; category: ChargeCategory; name: string; unitPriceCents: number; taxable: boolean; active: boolean }[];
}

export interface RatePlanView {
	id: string;
	roomTypeId: string;
	name: string;
	code: string;
	description: string;
	adjustmentKind: RateAdjustment;
	adjustmentValue: number;
	includedOccupancy: number;
	extraAdultCents: number;
	extraChildCents: number;
	refundable: boolean;
	freeCancellationDays: number | null;
	breakfastIncluded: boolean;
	minLos: number | null;
	isDefault: boolean;
	active: boolean;
}

export const GetSetup = query<SetupView>()({
	name: 'setup.get',
	path: '/api/setup',
	permission: 'setup.manage',
	input: z.object({})
});
