import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { TRANSFER_CHANNELS } from '$lib/shared/domain/enums';
import { MAX_PHOTO_BASE64 } from '$lib/shared/domain/photo';

export const UploadPaymentQr = command<{ paymentQrId: string }>()({
	name: 'setup.uploadPaymentQr',
	path: '/api/setup/payment-qr',
	permission: 'setup.manage',
	idempotent: true,
	input: z.object({
		channel: z.enum(TRANSFER_CHANNELS),
		/** Base64 without a data: prefix. */
		imageData: z.base64().min(1).max(MAX_PHOTO_BASE64)
	})
});
