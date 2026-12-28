import { staffCommand } from '$lib/server/cqrs/endpoint';
import { DeletePaymentQr } from '$lib/features/setup/delete-payment-qr/contract';
import { deletePaymentQr } from '$lib/features/setup/delete-payment-qr/handler.server';

export const POST = staffCommand(DeletePaymentQr, deletePaymentQr);
