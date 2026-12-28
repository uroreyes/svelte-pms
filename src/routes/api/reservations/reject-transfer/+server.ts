import { staffCommand } from '$lib/server/cqrs/endpoint';
import { RejectTransfer } from '$lib/features/reservations/reject-transfer/contract';
import { rejectTransfer } from '$lib/features/reservations/reject-transfer/handler.server';

export const POST = staffCommand(RejectTransfer, rejectTransfer);
