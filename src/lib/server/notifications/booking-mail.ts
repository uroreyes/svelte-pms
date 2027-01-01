/**
 * Booking mails to the guest account and the hotel payment inbox. Call only after the transaction has committed.
 * Text holds server and staff data only: never guest-typed values. Never log addresses, bodies or links.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { formatDate } from '$lib/shared/domain/dates';
import { TRANSFER_CHANNEL_LABEL } from '$lib/shared/domain/enums';
import { formatMoney } from '$lib/shared/domain/money';
import { addedTaxCents, stayLineLabel, stayLines } from '$lib/shared/domain/price-lines';
import type { DB } from '../db/client';
import { booking, guestAccount, property, reservation, reservationNight, roomType } from '../db/schema';
import type { GuestMail } from '../mail';
import { rateLimit } from '../security/rate-limit';

const HOUR_MS = 60 * 60 * 1000;
const GUEST_MAILS_PER_HOUR = 5;
const STAFF_ALERTS_PER_HOUR = 30;

type Message = Parameters<GuestMail['send']>[0];

/** The online booking matching `where`, with its rooms. Null when there is none or it has no guest account. */
async function loadBooking(db: DB, where: SQL) {
	const rows = await db
		.select({
			code: booking.confirmationCode,
			transferChannel: booking.transferChannel,
			depositDueCents: booking.depositDueCents,
			propertyId: property.id,
			hotel: property.name,
			slug: property.slug,
			currency: property.currency,
			paymentEmail: property.paymentEmail,
			bankDetails: property.bankTransferDetails,
			email: guestAccount.email,
			reservationId: reservation.id,
			status: reservation.status,
			checkIn: reservation.checkIn,
			checkOut: reservation.checkOut,
			totalCents: reservation.quotedTotalCents,
			roomType: roomType.name
		})
		.from(booking)
		.innerJoin(property, eq(property.id, booking.propertyId))
		.innerJoin(guestAccount, and(eq(guestAccount.id, booking.guestAccountId), eq(guestAccount.propertyId, booking.propertyId)))
		.innerJoin(reservation, and(eq(reservation.bookingId, booking.id), eq(reservation.propertyId, booking.propertyId)))
		.innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
		.where(where)
		.orderBy(asc(reservation.createdAt), asc(reservation.id));
	const first = rows[0];
	if (!first) return null;
	const nights = await db
		.select()
		.from(reservationNight)
		.where(inArray(reservationNight.reservationId, rows.map((r) => r.reservationId)))
		.orderBy(asc(reservationNight.date));
	const rooms = rows.map((r) => ({ ...r, nights: nights.filter((n) => n.reservationId === r.reservationId) }));
	return { ...first, paymentEmail: first.paymentEmail.trim(), rooms };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadBooking>>>;

const stay = (rooms: Loaded['rooms']) => ({
	arrival: rooms.map((r) => r.checkIn).sort()[0]!,
	departure: rooms.map((r) => r.checkOut).sort().at(-1)!
});

/** Price lines of a room with additional guests; none otherwise. Taxes are what the nightly prices do not already include. */
function breakdownLines(b: Loaded, room: Loaded['rooms'][number]): string[] {
	if (!room.nights.some((n) => (n.extraAdults ?? 0) + (n.extraChildren ?? 0) > 0)) return [];
	const money = (cents: number) => formatMoney(cents, b.currency);
	const taxCents = addedTaxCents(room.nights, room.totalCents);
	return [
		...stayLines(room.nights).map((l) => `  ${stayLineLabel(l, money)}: ${money(l.amountCents)}`),
		...(taxCents === 0 ? [] : [`  Taxes: ${money(taxCents)}`])
	];
}

function summary(b: Loaded, rooms: Loaded['rooms']): string[] {
	const { arrival, departure } = stay(rooms);
	return [
		`Booking code: ${b.code}`,
		`Stay: ${formatDate(arrival)} to ${formatDate(departure)}`,
		rooms.flatMap((r) => [`${r.roomType}: ${formatMoney(r.totalCents, b.currency)}`, ...breakdownLines(b, r)]).join('\n'),
		`Total: ${formatMoney(rooms.reduce((s, r) => s + r.totalCents, 0), b.currency)}`
	];
}

const lookupUrl = (b: Loaded, mail: GuestMail) => `${mail.appUrl}/book/${b.slug}/confirmation?code=${b.code}`;

/** All guest booking mails share one cap per address; over it the mail is dropped. */
async function sendToGuest(b: Loaded, mail: GuestMail, subject: string, lines: string[]): Promise<void> {
	if (!rateLimit(`booking-mail:${b.email}`, GUEST_MAILS_PER_HOUR, HOUR_MS)) return;
	await mail.send({ to: b.email, subject: `${subject} - ${b.hotel}`, text: lines.join('\n\n') });
}

function receivedLines(b: Loaded, mail: GuestMail): string[] {
	const url = lookupUrl(b, mail);
	if (!b.transferChannel) return [...summary(b, b.rooms), 'You pay at the hotel.', url];
	const bankDetails = b.transferChannel === 'BANK' ? b.bankDetails.trim() : '';
	return [
		'Your booking is NOT confirmed yet.',
		...summary(b, b.rooms),
		`Amount to transfer: ${formatMoney(b.depositDueCents ?? 0, b.currency)} (first night of each room). The rest is paid at the hotel.`,
		`Pay by: ${TRANSFER_CHANNEL_LABEL[b.transferChannel]}`,
		...(bankDetails ? [bankDetails] : []),
		b.paymentEmail
			? `After a successful transfer, email your payment details, including the transaction code (reference number), to ${b.paymentEmail}.`
			: 'After a successful transfer, contact the front desk with your transaction code.',
		`Payment instructions and QR code: ${url}`,
		'If you did not make this booking, ignore this email.'
	];
}

/** Null when there is no alert to send: not a transfer, no payment inbox, or over the property's cap. */
function staffAlert(b: Loaded, mail: GuestMail): Message | null {
	if (!b.transferChannel || !b.paymentEmail) return null;
	if (!rateLimit(`booking-alert:${b.propertyId}`, STAFF_ALERTS_PER_HOUR, HOUR_MS)) return null;
	return {
		to: b.paymentEmail,
		subject: `Transfer booking awaiting payment ${b.code}`,
		text: [
			`Booking code: ${b.code}`,
			`Channel: ${TRANSFER_CHANNEL_LABEL[b.transferChannel]}`,
			`Amount due: ${formatMoney(b.depositDueCents ?? 0, b.currency)}`,
			`Arrival: ${formatDate(stay(b.rooms).arrival)}`,
			`Rooms: ${b.rooms.length}`,
			`${mail.appUrl}/reservations/${b.reservationId}`
		].join('\n')
	};
}

/** "Booking received" to the guest account; for transfers also an alert to the hotel payment inbox. */
export async function sendBookingReceived(db: DB, confirmationCode: string, mail: GuestMail): Promise<void> {
	const b = await loadBooking(db, eq(booking.confirmationCode, confirmationCode));
	if (!b) return;
	const subject = b.transferChannel ? `Booking received, awaiting payment ${b.code}` : `Booking confirmed ${b.code}`;
	const alert = staffAlert(b, mail);
	const results = await Promise.allSettled([
		sendToGuest(b, mail, subject, receivedLines(b, mail)),
		alert ? mail.send(alert) : Promise.resolve()
	]);
	const failed = results.find((r) => r.status === 'rejected');
	if (failed) throw failed.reason;
}

/** Front desk's decision on a transfer, for the whole booking that `reservationId` belongs to. */
export async function sendTransferOutcome(db: DB, reservationId: string, outcome: 'CONFIRMED' | 'REJECTED', mail: GuestMail): Promise<void> {
	const [target] = await db.select({ bookingId: reservation.bookingId }).from(reservation).where(eq(reservation.id, reservationId)).limit(1);
	if (!target?.bookingId) return;
	const b = await loadBooking(db, eq(booking.id, target.bookingId));
	if (!b) return;

	if (outcome === 'CONFIRMED') {
		const rooms = b.rooms.filter((r) => r.status !== 'CANCELLED');
		if (!rooms.length) return;
		await sendToGuest(b, mail, `Booking confirmed ${b.code}`, [
			'We received your payment. Your booking is confirmed.',
			...summary(b, rooms),
			lookupUrl(b, mail)
		]);
		return;
	}
	await sendToGuest(b, mail, `Booking not confirmed ${b.code}`, [
		'We could not confirm your transfer, so the rooms were released.',
		...summary(b, b.rooms),
		b.paymentEmail
			? `If you already paid, email your transaction code to ${b.paymentEmail}.`
			: 'If you already paid, contact the front desk with your transaction code.'
	]);
}
