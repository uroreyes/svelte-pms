import { z } from 'zod';
import { command } from '$lib/shared/cqrs/contract';
import { cents, guestInput, id, isoDate, optionalText } from '$lib/shared/cqrs/schemas';
import { BOOKING_PAYMENT_CHOICES, TRANSFER_CHANNELS } from '$lib/shared/domain/enums';

export interface CreatedBooking {
	/** Booking (group) code — quote this for the whole stay. */
	confirmationCode: string;
	totalCents: number;
	rooms: { confirmationCode: string; totalCents: number }[];
	/** This hold was already booked with the same request; nothing was written. */
	replayed?: true;
}

export const CreateBooking = command<CreatedBooking>()({
	name: 'bookingEngine.book',
	path: '/api/public/bookings',
	permission: 'public',
	input: z.object({
		property: z.string().regex(/^[a-z0-9-]{1,60}$/),
		/** The guest's room hold; also the idempotency key. Omitted = no hold and no replay protection. */
		holdId: id.optional(),
		checkIn: isoDate,
		checkOut: isoDate,
		rooms: z
			.array(
				z.object({
					roomTypeId: id,
					ratePlanId: id.nullable().optional(),
					adults: z.number().int().min(1).max(20),
					children: z.number().int().min(0).max(20).default(0)
				})
			)
			.min(1)
			.max(5),
		guest: guestInput.extend({ email: z.email().max(254) }),
		notes: optionalText(500),
		/** The guest's choice only; no payment is recorded. */
		paymentChoice: z.enum(BOOKING_PAYMENT_CHOICES).default('PAY_AT_HOTEL'),
		/** Required for BANK_TRANSFER; ignored for PAY_AT_HOTEL. */
		transferChannel: z.enum(TRANSFER_CHANNELS).optional(),
		// Flat, not nested: audit redaction is by key name (PII_KEYS).
		billingName: optionalText(120),
		billingCompany: optionalText(160),
		billingAddress: optionalText(400),
		billingTaxId: optionalText(40),
		/** The total the guest saw for ALL rooms; the server re-quotes and rejects on mismatch. */
		expectedTotalCents: cents
	})
});
