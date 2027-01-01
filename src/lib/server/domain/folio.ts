/**
 * Folio ledger kernel. Ledger rows are append-only (DB trigger); folio totals are a
 * projection updated in the same transaction while the folio row is locked.
 */
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { reversedItemIds } from '$lib/shared/domain/folio';
import type { IsoDate } from '$lib/shared/domain/dates';
import type { FolioItemType, PaymentKind, PaymentMethod } from '$lib/shared/domain/enums';
import { folioNightText } from '$lib/shared/domain/price-lines';
import { applyTaxes, type TaxLine, type TaxRule } from '$lib/shared/domain/tax';
import type { Tx } from '../db/client';
import { booking, folio, folioItem, folioItemTax, folioPayment, guest, reservation, reservationNight, roomUnit } from '../db/schema';
import { conflict, notFound } from '../cqrs/errors';
import type { ReservationRow } from './reservations';

export type FolioRow = typeof folio.$inferSelect;
export type FolioItemRow = typeof folioItem.$inferSelect;
export type FolioPaymentRow = typeof folioPayment.$inferSelect;

export async function lockFolio(tx: Tx, propertyId: string, folioId: string): Promise<FolioRow> {
	const [row] = await tx
		.select()
		.from(folio)
		.where(and(eq(folio.id, folioId), eq(folio.propertyId, propertyId)))
		.for('update');
	if (!row) throw notFound('Folio');
	return row;
}

export async function lockReservationFolios(tx: Tx, reservationId: string): Promise<FolioRow[]> {
	// Locked by id, the same order as transfer-item; returned oldest first.
	const rows = await tx.select().from(folio).where(eq(folio.reservationId, reservationId)).orderBy(asc(folio.id)).for('update');
	return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

export function assertOpen(f: FolioRow): void {
	if (f.status !== 'OPEN') throw conflict('This folio is settled and can no longer be changed');
}

export async function openFolio(
	tx: Tx,
	input: {
		propertyId: string;
		reservationId: string;
		label: string;
		payerName: string;
		isPrimary: boolean;
		receivesRoomCharges: boolean;
		companyName?: string | null;
		taxId?: string | null;
		billingAddress?: string | null;
	}
): Promise<string> {
	const [row] = await tx.insert(folio).values(input).returning({ id: folio.id });
	return row!.id;
}

/** Existing primary folio, or a new 'Guest' one. Caller must hold the reservation lock. */
export async function ensurePrimaryFolio(tx: Tx, res: Pick<ReservationRow, 'id' | 'propertyId' | 'guestId' | 'bookingId'>): Promise<string> {
	const [existing] = await tx
		.select({ id: folio.id })
		.from(folio)
		.where(and(eq(folio.reservationId, res.id), eq(folio.propertyId, res.propertyId), eq(folio.isPrimary, true)))
		.limit(1);
	if (existing) return existing.id;

	const [g] = await tx
		.select({ firstName: guest.firstName, lastName: guest.lastName })
		.from(guest)
		.where(and(eq(guest.id, res.guestId), eq(guest.propertyId, res.propertyId)));
	if (!g) throw notFound('Guest');
	// Online bookings carry the payer's billing details; every room of the booking gets the same prefill.
	const [billing] = res.bookingId
		? await tx
				.select({ name: booking.billingName, company: booking.billingCompany, address: booking.billingAddress, taxId: booking.billingTaxId })
				.from(booking)
				.where(and(eq(booking.id, res.bookingId), eq(booking.propertyId, res.propertyId)))
		: [];

	return openFolio(tx, {
		propertyId: res.propertyId,
		reservationId: res.id,
		label: 'Guest',
		payerName: billing?.name || `${g.firstName} ${g.lastName}`,
		companyName: billing?.company,
		taxId: billing?.taxId,
		billingAddress: billing?.address,
		isPrimary: true,
		receivesRoomCharges: true
	});
}

async function bumpTotals(tx: Tx, folioId: string, chargesDelta: number, paymentsDelta: number): Promise<void> {
	await tx
		.update(folio)
		.set({
			totalChargesCents: sql`${folio.totalChargesCents} + ${chargesDelta}`,
			totalPaymentsCents: sql`${folio.totalPaymentsCents} + ${paymentsDelta}`,
			balanceCents: sql`${folio.balanceCents} + ${chargesDelta - paymentsDelta}`
		})
		.where(eq(folio.id, folioId));
}

export interface NewItem {
	type: FolioItemType;
	category: string;
	description: string;
	quantity: number;
	unitPriceCents: number;
	amountCents: number;
	taxCents: number;
	totalCents: number;
	serviceDate?: IsoDate | null;
	reversesItemId?: string | null;
	voidReason?: string | null;
	staffUserId: string;
	/** Breakdown of `taxCents` by tax rule; must sum to taxCents. */
	taxes?: TaxLine[];
}

/** Caller must hold the folio lock. */
export async function appendItem(tx: Tx, f: FolioRow, { taxes = [], ...item }: NewItem): Promise<string> {
	assertOpen(f);
	const [row] = await tx
		.insert(folioItem)
		.values({ ...item, folioId: f.id })
		.returning({ id: folioItem.id });
	if (taxes.length > 0) {
		await tx.insert(folioItemTax).values(taxes.map((t) => ({ folioItemId: row!.id, taxRuleId: t.ruleId, name: t.name, amountCents: t.amountCents })));
	}
	await bumpTotals(tx, f.id, item.totalCents, 0);
	return row!.id;
}

/** Tax lines of a posted item (to mirror on reversal / transfer). */
export async function itemTaxes(tx: Tx, itemId: string): Promise<TaxLine[]> {
	const rows = await tx.select().from(folioItemTax).where(eq(folioItemTax.folioItemId, itemId));
	return rows.map((r) => ({ ruleId: r.taxRuleId, name: r.name, amountCents: r.amountCents }));
}

export interface NewPayment {
	method: PaymentMethod;
	kind: PaymentKind;
	amountCents: number;
	referenceNo?: string | null;
	relatedPaymentId?: string | null;
	reason?: string | null;
	staffUserId: string;
}

/** Caller must hold the folio lock. */
export async function appendPayment(tx: Tx, f: FolioRow, payment: NewPayment): Promise<string> {
	assertOpen(f);
	const [row] = await tx
		.insert(folioPayment)
		.values({ ...payment, folioId: f.id })
		.returning({ id: folioPayment.id });
	await bumpTotals(tx, f.id, 0, payment.amountCents);
	return row!.id;
}

/** Insert the negated mirror of an item (void / transfer-out). */
export async function reverseItem(tx: Tx, f: FolioRow, original: FolioItemRow, reason: string, staffUserId: string): Promise<string> {
	if (original.reversesItemId) throw conflict('A reversal entry cannot itself be voided');
	const [already] = await tx.select({ id: folioItem.id }).from(folioItem).where(eq(folioItem.reversesItemId, original.id)).limit(1);
	if (already) throw conflict('This line has already been voided');
	return appendItem(tx, f, {
		type: original.type,
		category: original.category,
		description: `VOID: ${original.description}`,
		quantity: -original.quantity,
		unitPriceCents: original.unitPriceCents,
		amountCents: -original.amountCents,
		taxCents: -original.taxCents,
		totalCents: -original.totalCents,
		serviceDate: original.serviceDate,
		reversesItemId: original.id,
		voidReason: reason,
		staffUserId,
		taxes: (await itemTaxes(tx, original.id)).map((t) => ({ ...t, amountCents: -t.amountCents }))
	});
}

/** Live (non-reversed) ROOM charges with a service date, across all folios of a reservation, by date. */
export async function liveRoomItems(tx: Tx, reservationId: string): Promise<FolioItemRow[]> {
	const rows = await tx
		.select({ item: folioItem })
		.from(folioItem)
		.innerJoin(folio, eq(folio.id, folioItem.folioId))
		.where(and(eq(folio.reservationId, reservationId), eq(folioItem.type, 'ROOM'), isNotNull(folioItem.serviceDate)))
		.orderBy(asc(folioItem.serviceDate), asc(folioItem.id));
	const items = rows.map((r) => r.item);
	const reversed = reversedItemIds(items);
	return items.filter((i) => !i.reversesItemId && !reversed.has(i.id));
}

/** Service dates that already carry a live ROOM charge, across all folios of a reservation. */
export async function postedRoomDates(tx: Tx, reservationId: string): Promise<Set<IsoDate>> {
	return new Set((await liveRoomItems(tx, reservationId)).map((i) => i.serviceDate!));
}

/** The folio room nights route to: the flagged router if open, else the primary. */
export function roomChargeFolio(folios: readonly FolioRow[]): FolioRow {
	const target = folios.find((f) => f.receivesRoomCharges && f.status === 'OPEN') ?? folios.find((f) => f.isPrimary);
	if (!target) throw conflict('Reservation has no folio');
	return target;
}

type ReservationNightRow = typeof reservationNight.$inferSelect;

async function bookedNights(tx: Tx, reservationId: string, dates: readonly IsoDate[]): Promise<ReservationNightRow[]> {
	return tx
		.select()
		.from(reservationNight)
		.where(and(eq(reservationNight.reservationId, reservationId), inArray(reservationNight.date, [...dates])))
		.orderBy(asc(reservationNight.date));
}

const nightText = (date: IsoDate): string => `Night of ${date}`;

/** The one ROOM line of a booked night: all-in rate, taxes for the whole party. */
function roomNightItem(night: ReservationNightRow, args: { roomLabel: string; guests: number; taxRules: readonly TaxRule[]; staffUserId: string }): NewItem {
	const t = applyTaxes(args.taxRules, night.rateCents, { scope: 'ROOM', units: 1, guests: args.guests });
	return {
		type: 'ROOM',
		category: 'ROOM',
		description: `${args.roomLabel}${nightText(night.date)}${folioNightText(night)}`,
		quantity: 1,
		unitPriceCents: night.rateCents,
		amountCents: t.netCents,
		taxCents: t.taxCents,
		totalCents: t.totalCents,
		serviceDate: night.date,
		staffUserId: args.staffUserId,
		taxes: t.taxes
	};
}

/**
 * Posts the booked nightly rate (+ tax) for each date not yet posted.
 * Caller must hold the reservation lock and the folio locks.
 */
export async function postRoomNights(
	tx: Tx,
	args: { reservation: ReservationRow; folios: readonly FolioRow[]; dates: readonly IsoDate[]; taxRules: readonly TaxRule[]; staffUserId: string }
): Promise<number> {
	if (args.dates.length === 0) return 0;
	const target = roomChargeFolio(args.folios);
	const posted = await postedRoomDates(tx, args.reservation.id);
	const nights = await bookedNights(tx, args.reservation.id, args.dates);
	let roomLabel = '';
	if (args.reservation.roomUnitId) {
		const [unit] = await tx.select({ n: roomUnit.roomNumber }).from(roomUnit).where(eq(roomUnit.id, args.reservation.roomUnitId));
		roomLabel = unit ? `Room ${unit.n} · ` : '';
	}
	const guests = args.reservation.adults + args.reservation.children;
	let count = 0;
	for (const night of nights) {
		if (posted.has(night.date)) continue;
		await appendItem(tx, target, roomNightItem(night, { roomLabel, guests, taxRules: args.taxRules, staffUserId: args.staffUserId }));
		count++;
	}
	return count;
}

/**
 * Voids and re-posts already charged nights whose amounts no longer match `reservation_night` or the party.
 * The new line goes to the folio the old one is on and keeps its room label (the guest may have moved since).
 * `reservation` carries the NEW party. Caller must hold the reservation lock and the folio locks.
 */
export async function correctRoomNights(
	tx: Tx,
	args: { reservation: ReservationRow; folios: readonly FolioRow[]; dates: readonly IsoDate[]; taxRules: readonly TaxRule[]; staffUserId: string }
): Promise<number> {
	if (args.dates.length === 0) return 0;
	const nights = new Map((await bookedNights(tx, args.reservation.id, args.dates)).map((n) => [n.date, n]));
	const guests = args.reservation.adults + args.reservation.children;
	let count = 0;
	for (const live of await liveRoomItems(tx, args.reservation.id)) {
		const night = nights.get(live.serviceDate!);
		if (!night) continue;
		const roomLabel = live.description.slice(0, Math.max(0, live.description.indexOf(nightText(night.date))));
		const next = roomNightItem(night, { roomLabel, guests, taxRules: args.taxRules, staffUserId: args.staffUserId });
		const same =
			next.unitPriceCents === live.unitPriceCents && next.amountCents === live.amountCents && next.taxCents === live.taxCents && next.totalCents === live.totalCents;
		if (same) continue;
		const f = args.folios.find((x) => x.id === live.folioId);
		if (!f) throw notFound('Folio');
		await reverseItem(tx, f, live, 'Guests or rate changed', args.staffUserId);
		await appendItem(tx, f, next);
		count++;
	}
	return count;
}

/** Reservation that owns the folio, for status checks. */
export async function reservationOfFolio(tx: Tx, f: FolioRow) {
	const [row] = await tx.select().from(reservation).where(eq(reservation.id, f.reservationId)).limit(1);
	if (!row) throw notFound('Reservation');
	return row;
}
