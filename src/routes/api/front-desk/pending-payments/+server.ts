import { staffQuery } from '$lib/server/cqrs/endpoint';
import { GetPendingPayments } from '$lib/features/front-desk/get-pending-payments/contract';
import { getPendingPayments } from '$lib/features/front-desk/get-pending-payments/handler.server';

export const GET = staffQuery(GetPendingPayments, getPendingPayments);
