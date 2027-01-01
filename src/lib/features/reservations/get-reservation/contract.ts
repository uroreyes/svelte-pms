import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import { id } from '$lib/shared/cqrs/schemas';
import type { BookingPaymentChoice, HousekeepingStatus, ReservationSource, ReservationStatus, TransferChannel } from '$lib/shared/domain/enums';
import type { NightRate } from '$lib/shared/domain/money';
import type { ExtraTerms } from '$lib/shared/domain/pricing';

export interface ReservationDetailView {
	businessDate: string;
	currency: string;
	reservation: {
		id: string;
		confirmationCode: string;
		status: ReservationStatus;
		source: ReservationSource;
		externalRef: string | null;
		checkIn: string;
		checkOut: string;
		nights: number;
		/** Booked price per night, by date. */
		nightRates: NightRate[];
		adults: number;
		children: number;
		quotedTotalCents: number;
		overbooked: boolean;
		notes: string | null;
		depositCents: number | null;
		depositReference: string | null;
		roomType: { id: string; name: string };
		/** The booked plan. It can belong to another room type (after a room move) or be disabled. */
		ratePlan: { id: string | null; name: string; refundable: boolean; breakfastIncluded: boolean } & ExtraTerms;
		booking: { code: string; rooms: { id: string; confirmationCode: string; roomTypeName: string; status: ReservationStatus }[] } | null;
		/** Set for every online booking, single-room included. */
		webBooking: {
			code: string;
			paymentChoice: BookingPaymentChoice;
			billingName: string | null;
			billingCompany: string | null;
			billingAddress: string | null;
			billingTaxId: string | null;
			transferChannel: TransferChannel | null;
			depositDueCents: number | null;
			transferReference: string | null;
			/** Quoted total of the booking's PENDING rooms (awaiting front desk confirmation). */
			pendingTotalCents: number;
			pendingRooms: number;
		} | null;
		room: { id: string; roomNumber: string; housekeepingStatus: HousekeepingStatus } | null;
	};
	guest: {
		firstName: string;
		lastName: string;
		email: string | null;
		phone: string | null;
		idDocumentType: string | null;
		/** Only the last 4 characters are ever exposed. */
		idDocumentMasked: string | null;
	};
	rooms: { id: string; roomNumber: string; housekeepingStatus: HousekeepingStatus; ready: boolean; free: boolean }[];
	/** For modify-reservation. */
	roomTypes: {
		id: string;
		name: string;
		maxOccupancy: number;
		maxAdults: number | null;
		maxChildren: number | null;
		plans: ({ id: string | null; name: string } & ExtraTerms)[];
	}[];
	/** For in-house room moves: every room, free from today until departure. */
	moveTargets: { id: string; roomNumber: string; roomTypeName: string; housekeepingStatus: HousekeepingStatus; ready: boolean; free: boolean }[];
	checkInBlockers: string[];
}

export const GetReservation = query<ReservationDetailView>()({
	name: 'reservations.detail',
	path: '/api/reservations/detail',
	permission: 'reservations.view',
	input: z.object({ reservationId: id })
});
