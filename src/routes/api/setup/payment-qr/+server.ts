import { staffCommand } from '$lib/server/cqrs/endpoint';
import { MAX_UPLOAD_BODY_BYTES } from '$lib/shared/domain/photo';
import { UploadPaymentQr } from '$lib/features/setup/upload-payment-qr/contract';
import { uploadPaymentQr } from '$lib/features/setup/upload-payment-qr/handler.server';

export const POST = staffCommand(UploadPaymentQr, uploadPaymentQr, { maxBodyBytes: MAX_UPLOAD_BODY_BYTES });
