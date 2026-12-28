import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { id, positiveCents } from '$lib/shared/cqrs/schemas';
import { normalizeReference } from '$lib/shared/domain/transfer';

export const ConfirmTransfer = command<{ reservationId: string; confirmedRooms: number }>()({
	name: 'reservations.confirmTransfer',
	path: '/api/reservations/confirm-transfer',
	permission: 'folio.manage',
	idempotent: true,
	input: z.object({
		reservationId: id,
		amountCents: positiveCents,
		referenceNo: z
			.string()
			.max(80)
			.transform(normalizeReference)
			.pipe(z.string().regex(/^[A-Z0-9]{4,40}$/, 'Enter the transaction code (4–40 letters or digits)'))
	})
});
