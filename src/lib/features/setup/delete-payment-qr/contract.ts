import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { TRANSFER_CHANNELS, type TransferChannel } from '$lib/shared/domain/enums';

export const DeletePaymentQr = command<{ channel: TransferChannel }>()({
	name: 'setup.deletePaymentQr',
	path: '/api/setup/payment-qr/delete',
	permission: 'setup.manage',
	input: z.object({ channel: z.enum(TRANSFER_CHANNELS) })
});
