import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';

/** Count of online transfer bookings waiting for front desk confirmation (badge source). */
export interface PendingPaymentsView {
	/** Distinct bookings with at least one PENDING room. */
	count: number;
	/** ISO timestamp of the newest such booking, or null when none. */
	latestBookedAt: string | null;
}

export const GetPendingPayments = query<PendingPaymentsView>()({
	name: 'frontDesk.pendingPayments',
	path: '/api/front-desk/pending-payments',
	permission: 'frontDesk.view',
	input: z.object({})
});
