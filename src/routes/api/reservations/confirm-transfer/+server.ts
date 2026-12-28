import { staffCommand } from '$lib/server/cqrs/endpoint';
import { ConfirmTransfer } from '$lib/features/reservations/confirm-transfer/contract';
import { confirmTransfer } from '$lib/features/reservations/confirm-transfer/handler.server';

export const POST = staffCommand(ConfirmTransfer, confirmTransfer);
