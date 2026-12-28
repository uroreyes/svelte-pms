import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import { isoDate } from '$lib/shared/cqrs/schemas';
import type { ReservationSource, ReservationStatus, TransferChannel } from '$lib/shared/domain/enums';

export interface OpsRow {
	reservationId: string;
	confirmationCode: string;
	guestName: string;
	roomTypeName: string;
	roomNumber: string | null;
	checkIn: string;
	checkOut: string;
	status: ReservationStatus;
	source: ReservationSource;
	adults: number;
	children: number;
	balanceCents: number;
}

/** One online transfer booking waiting for front desk confirmation. */
export interface AwaitingPaymentRow {
	/** The booking's oldest PENDING room. */
	reservationId: string;
	bookingCode: string;
	guestName: string;
	/** Earliest check-in among the booking's PENDING rooms. */
	checkIn: string;
	/** ISO timestamp the booking was made. */
	bookedAt: string;
	channel: TransferChannel | null;
	depositDueCents: number;
	rooms: number;
}

export interface DailyOpsView {
	date: string;
	businessDate: string;
	timezone: string;
	currency: string;
	arrivals: OpsRow[];
	departures: OpsRow[];
	inHouse: OpsRow[];
	/** Checked in past their departure date — not billed until extended or checked out. */
	overstays: OpsRow[];
	/** Confirmed arrivals from earlier dates that never checked in (night audit marks them NO_SHOW). */
	pendingNoShows: OpsRow[];
	/** Online transfer bookings with PENDING rooms, any date, oldest booking first. */
	awaitingPayment: AwaitingPaymentRow[];
}

export const GetDailyOps = query<DailyOpsView>()({
	name: 'frontDesk.dailyOps',
	path: '/api/front-desk/daily-ops',
	permission: 'frontDesk.view',
	input: z.object({ date: isoDate.optional() })
});
