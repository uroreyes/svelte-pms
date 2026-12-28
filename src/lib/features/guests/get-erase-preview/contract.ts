import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';
import type { ReservationStatus } from '$lib/shared/domain/enums';

interface ErasePreviewStay {
	confirmationCode: string;
	checkIn: string;
	checkOut: string;
	status: ReservationStatus;
}

export interface ErasePreviewView {
	/** Sorted; sent back unchanged to `guests.erase`. */
	guestIds: string[];
	/** Sorted, 0 or 1; non-empty means that online account will be deleted. */
	accountIds: string[];
	stays: (ErasePreviewStay & { guestId: string; guestName: string })[];
	/** Booked by the account for other guests: not erased, only unlinked. No names. */
	otherAccountStays: ErasePreviewStay[];
	/** An account under another email booked some of these stays; it is kept. */
	keptAccount: boolean;
	blocked: 'LIVE_STAY' | 'OPEN_BALANCE' | null;
}

export const GetErasePreview = query<ErasePreviewView>()({
	name: 'guests.erasePreview',
	path: '/api/guests/erase-preview',
	permission: 'guests.erase',
	input: z.object({ reservationId: id })
});
