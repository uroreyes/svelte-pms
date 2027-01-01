import { createHash } from 'node:crypto';
import { and, countDistinct, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { booking, bookingHold, bookingHoldRoom, guest, guestAccount, reservation } from '$lib/server/db/schema';
import type { Tx } from '$lib/server/db/client';
import type { PublicCommandHandler } from '$lib/server/cqrs/execute';
import { conflict, invalid, unauthenticated } from '$lib/server/cqrs/errors';
import { businessDate, loadPropertyBySlug } from '$lib/server/domain/property';
import { createReservation, uniqueConfirmationCode } from '$lib/server/domain/reservations';
import { lockHold } from '../holds.server';
import { loadTransferInstructions } from '../transfer.server';
import type { CreateBooking, CreatedBooking } from './contract';

/** Unpaid transfer bookings hold inventory until staff act, so one account may only have this many. */
const MAX_PENDING_TRANSFER_BOOKINGS = 2;
/** Upcoming unpaid bookings (pay at hotel or awaiting transfer) per account or contact email. */
const MAX_UNPAID_BOOKINGS = 3;

interface BookingCapSubject {
	propertyId: string;
	accountId: string;
	contactEmail: string;
	today: string;
	byTransfer: boolean;
	/** Replaces both limits (local testing only). */
	limit?: number;
}

async function assertUnderBookingCaps(tx: Tx, { propertyId, accountId, contactEmail, today, byTransfer, limit }: BookingCapSubject): Promise<void> {
	// Serializes submits by account, then by contact email, so parallel ones cannot all pass the counts.
	const [accountRow] = await tx
		.select({ id: guestAccount.id })
		.from(guestAccount)
		.where(and(eq(guestAccount.id, accountId), eq(guestAccount.propertyId, propertyId)))
		.for('no key update');
	if (!accountRow) throw unauthenticated();
	await tx.execute(sql`select pg_advisory_xact_lock(14, hashtext(${propertyId}::text || ':' || lower(${contactEmail}::text)))`);

	if (byTransfer) {
		const [pending] = await tx
			.select({ total: countDistinct(booking.id) })
			.from(booking)
			.innerJoin(reservation, eq(reservation.bookingId, booking.id))
			.where(and(eq(booking.guestAccountId, accountId), eq(booking.propertyId, propertyId), eq(reservation.status, 'PENDING')));
		if (pending!.total >= (limit ?? MAX_PENDING_TRANSFER_BOOKINGS)) {
			throw conflict('You already have bookings awaiting payment. Pay for them or contact the front desk before booking again');
		}
	}

	const [unpaid] = await tx
		.select({ total: countDistinct(booking.id) })
		.from(booking)
		.innerJoin(reservation, eq(reservation.bookingId, booking.id))
		.innerJoin(guest, eq(guest.id, reservation.guestId))
		.where(
			and(
				eq(booking.propertyId, propertyId),
				or(eq(booking.guestAccountId, accountId), sql`lower(${guest.email}) = lower(${contactEmail}::text)`),
				gt(reservation.checkOut, today),
				or(eq(reservation.status, 'PENDING'), and(eq(reservation.status, 'CONFIRMED'), isNull(booking.transferReference)))
			)
		);
	if (unpaid!.total >= (limit ?? MAX_UNPAID_BOOKINGS)) {
		throw conflict('You have reached the limit of upcoming unpaid bookings. Please contact the front desk to book more.');
	}
}

async function bookingCode(tx: Tx): Promise<string> {
	for (let i = 0; i < 5; i++) {
		const code = await uniqueConfirmationCode(tx); // unique among reservations
		const [hit] = await tx.select({ id: booking.id }).from(booking).where(eq(booking.confirmationCode, code)).limit(1);
		if (!hit) return code;
	}
	throw new Error('Could not allocate a booking code');
}

/**
 * Instant direct booking for 1–5 rooms, for a guest signed in at this property. All rooms succeed or none do (one transaction).
 * BANK_TRANSFER rooms are PENDING (inventory consumed, nothing posted) until front desk confirms the payment.
 * Rooms are processed in room-type order so concurrent multi-room bookings lock inventory consistently.
 * With a holdId the booking is idempotent: the hold row lock serializes submits and an identical retry gets the first ack.
 */
export const makeCreateBooking = (limit?: number): PublicCommandHandler<typeof CreateBooking> => async (input, { db, now, account }) => {
	const { rooms, guest: g } = input;
	const p = await loadPropertyBySlug(db, input.property);
	// Before the hold lookup, so a replay never answers someone who is not signed in here.
	if (account?.propertyId !== p.id) throw unauthenticated();
	const requestHash = createHash('sha256').update(JSON.stringify([account.accountId, input])).digest('hex');
	const hold = input.holdId ? await lockHold(db, p.id, input.holdId) : null;
	if (hold?.result) {
		if (hold.requestHash === requestHash) return { ...hold.result, replayed: true };
		const code = hold.result.confirmationCode;
		throw conflict(`You already booked with this session. Your booking code is ${code}.`, { bookedCode: code });
	}
	if (input.holdId && !hold?.active) throw conflict('Your session has expired — refresh to continue', { expired: true });
	const today = businessDate(p, now);
	if (input.checkIn < today) throw invalid('Check-in cannot be in the past');
	const byTransfer = input.paymentChoice === 'BANK_TRANSFER';
	const transferChannel = byTransfer ? (input.transferChannel ?? null) : null;
	if (byTransfer) {
		const transfer = await loadTransferInstructions(db, p);
		if (!transfer) throw invalid('Bank transfer is not available for this property');
		if (!transfer.options.some((o) => o.channel === transferChannel)) throw invalid('Choose GCash or bank transfer');
	}
	await assertUnderBookingCaps(db, { propertyId: p.id, accountId: account.accountId, contactEmail: g.email, today, byTransfer, limit });

	const [guestRow] = await db
		.insert(guest)
		.values({ propertyId: p.id, firstName: g.firstName, lastName: g.lastName, email: g.email, phone: g.phone ?? null })
		.returning({ id: guest.id });
	const [b] = await db
		.insert(booking)
		.values({
			propertyId: p.id,
			confirmationCode: await bookingCode(db),
			guestId: guestRow!.id,
			guestAccountId: account.accountId,
			source: 'DIRECT',
			paymentChoice: input.paymentChoice,
			transferChannel,
			billingName: input.billingName ?? null,
			billingCompany: input.billingCompany ?? null,
			billingAddress: input.billingAddress ?? null,
			billingTaxId: input.billingTaxId ?? null
		})
		.returning();

	const ordered = rooms.map((r, i) => ({ ...r, i })).sort((a, b2) => a.roomTypeId.localeCompare(b2.roomTypeId) || a.i - b2.i);
	const created: { i: number; confirmationCode: string; totalCents: number }[] = [];
	let depositDueCents = 0;
	for (const r of ordered) {
		const res = await createReservation(db, {
			propertyId: p.id,
			roomTypeId: r.roomTypeId,
			ratePlanId: r.ratePlanId ?? null,
			checkIn: input.checkIn,
			checkOut: input.checkOut,
			adults: r.adults,
			children: r.children,
			guest: g,
			guestId: guestRow!.id,
			bookingId: b!.id,
			holdId: hold?.id,
			source: 'DIRECT',
			notes: input.notes,
			overbookPolicy: 'reject',
			status: byTransfer ? 'PENDING' : 'CONFIRMED'
		});
		depositDueCents += res.depositCents;
		created.push({ i: r.i, confirmationCode: res.confirmationCode, totalCents: res.totalCents });
	}
	const totalCents = created.reduce((s, c) => s + c.totalCents, 0);
	if (totalCents !== input.expectedTotalCents) {
		throw conflict('The price for this stay has changed — please review the new total', { totalCents });
	}
	if (byTransfer) await db.update(booking).set({ depositDueCents }).where(eq(booking.id, b!.id));
	const result: CreatedBooking = {
		confirmationCode: b!.confirmationCode,
		totalCents,
		rooms: created.sort((a, c) => a.i - c.i).map(({ confirmationCode, totalCents: t }) => ({ confirmationCode, totalCents: t }))
	};
	if (hold) {
		await db.delete(bookingHoldRoom).where(eq(bookingHoldRoom.holdId, hold.id));
		await db.update(bookingHold).set({ result, requestHash }).where(eq(bookingHold.id, hold.id));
	}
	return result;
};

/** With the normal limits. */
export const createBooking = makeCreateBooking();
