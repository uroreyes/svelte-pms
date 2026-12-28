import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';

export const RejectTransfer = command<{ reservationId: string; cancelledRooms: number }>()({
	name: 'reservations.rejectTransfer',
	path: '/api/reservations/reject-transfer',
	permission: 'reservations.manage',
	input: z.object({ reservationId: id })
});
