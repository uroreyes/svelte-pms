import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { currencyCode, ianaTimezone, shortText } from '$lib/shared/cqrs/schemas';
import { ROOM_POSTING_MODES } from '$lib/shared/domain/enums';

export const UpdatePropertySettings = command<{ propertyId: string }>()({
	name: 'setup.updatePropertySettings',
	path: '/api/setup/property',
	permission: 'setup.manage',
	input: z.object({
		name: shortText(120),
		address: z.string().trim().max(300),
		currency: currencyCode,
		timezone: ianaTimezone,
		roomPostingMode: z.enum(ROOM_POSTING_MODES),
		/** Omitted = keep, '' = clear (hides bank transfer on the booking page). */
		bankTransferDetails: z.string().trim().max(500).optional(),
		/** Inbox for guests' transfer proofs. Omitted = keep, '' = clear (hides GCash / bank transfer). */
		paymentEmail: z.union([z.literal(''), z.email().max(254)]).optional(),
		/** Hotel page content. Omitted = keep, '' / [] = clear. */
		description: z.string().trim().max(2000).optional(),
		facilities: z.array(shortText(60)).max(40).optional(),
		checkInTime: z.string().trim().max(40).optional(),
		checkOutTime: z.string().trim().max(40).optional(),
		importantInfo: z.string().trim().max(2000).optional(),
		childPolicy: z.string().trim().max(1000).optional(),
		extraBedPolicy: z.string().trim().max(1000).optional(),
		petPolicy: z.string().trim().max(1000).optional(),
		bookingTerms: z.string().trim().max(4000).optional(),
		/** Omitted = keep. Minutes a guest's rooms stay held on the booking page. */
		holdMinutes: z.number().int().min(1).max(60).optional()
	})
});
