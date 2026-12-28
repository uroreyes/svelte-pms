import { publicFile } from '$lib/server/cqrs/endpoint';
import { GetPaymentQr } from '$lib/features/booking-engine/get-payment-qr/contract';
import { getPaymentQr } from '$lib/features/booking-engine/get-payment-qr/handler.server';

export const GET = publicFile(GetPaymentQr, getPaymentQr, { rate: { limit: 600, windowMs: 60_000 } });
