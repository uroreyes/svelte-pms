import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { id, isoDate } from '$lib/shared/cqrs/schemas';

export interface HeldRooms {
	/** Seconds left on the hold; null when no rooms are held. */
	expiresInSeconds: number | null;
	/** An expired hold with rooms was held again. */
	renewed: boolean;
	/** Set when this session already booked; nothing is held. */
	bookedCode: string | null;
}

/** Declarative: "my hold is exactly these rooms and dates". An empty list releases the rooms. */
export const HoldRooms = command<HeldRooms>()({
	name: 'bookingEngine.hold',
	path: '/api/public/holds',
	permission: 'public',
	input: z.object({
		property: z.string().regex(/^[a-z0-9-]{1,60}$/),
		holdId: id,
		checkIn: isoDate,
		checkOut: isoDate,
		/** One entry per room: repeats are the quantity. */
		roomTypeIds: z.array(id.transform((v) => v.toLowerCase())).max(5)
	})
});
