import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';

/** `guestIds` and `accountIds` are what the preview showed; the command refuses if the match has changed since. */
export const EraseGuest = command<{ reservationId: string; guests: number; accounts: number }>()({
	name: 'guests.erase',
	path: '/api/guests/erase',
	permission: 'guests.erase',
	input: z.object({ reservationId: id, guestIds: z.array(id).min(1).max(500), accountIds: z.array(id).max(1) })
});
