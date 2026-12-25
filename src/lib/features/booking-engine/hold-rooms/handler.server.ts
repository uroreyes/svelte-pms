import { createHash } from 'node:crypto';
import { and, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import { evaluateStay } from '$lib/shared/domain/availability';
import { diffDays } from '$lib/shared/domain/dates';
import { bookingHold, bookingHoldRoom, roomType } from '$lib/server/db/schema';
import type { PublicCommandHandler } from '$lib/server/cqrs/execute';
import { conflict, DomainError, invalid, notFound } from '$lib/server/cqrs/errors';
import { heldByDate, lockInventory, toDayInventory } from '$lib/server/domain/inventory';
import { businessDate, loadPropertyBySlug } from '$lib/server/domain/property';
import { validateStay } from '$lib/server/domain/reservations';
import { CALENDAR_MAX_AHEAD_DAYS } from '../get-calendar/contract';
import { lockHold } from '../holds.server';
import type { HeldRooms, HoldRooms } from './contract';

// shortcut: rotating addresses (incl. within an IPv6 /64) bypass this per-address cap, add CAPTCHA (PR-14) when abused.
export const MAX_HELD_ROOMS_PER_CLIENT = 10;

const nothingHeld = (bookedCode: string | null = null): HeldRooms => ({ expiresInSeconds: null, renewed: false, bookedCode });

/** Lock order: client advisory lock → hold row → inventory (room type id, date). Expiry uses the DB clock only. */
export const holdRooms: PublicCommandHandler<typeof HoldRooms> = async ({ property, holdId, checkIn, checkOut, roomTypeIds }, { db, now, clientKey }) => {
	const p = await loadPropertyBySlug(db, property);
	const expiresAt = sql`now() + make_interval(mins => ${p.holdMinutes}::int)`;

	// SKIP LOCKED: cleanup must never wait on (or deadlock with) another session.
	const stale = db
		.select({ id: bookingHold.id })
		.from(bookingHold)
		.where(and(eq(bookingHold.propertyId, p.id), lt(bookingHold.expiresAt, sql`now() - interval '1 day'`)))
		.for('update', { skipLocked: true });
	await db.delete(bookingHold).where(inArray(bookingHold.id, stale));

	const clientHash = clientKey ? createHash('sha256').update(clientKey).digest('hex') : '';
	// Serialises requests from one address so the cap below cannot be raced.
	if (clientHash) await db.execute(sql`select pg_advisory_xact_lock(hashtext(${clientHash}))`);

	let hold = await lockHold(db, p.id, holdId);
	if (hold?.result) return nothingHeld(hold.result.confirmationCode);

	if (roomTypeIds.length === 0) {
		if (hold) await db.delete(bookingHoldRoom).where(eq(bookingHoldRoom.holdId, hold.id));
		return nothingHeld();
	}

	const today = businessDate(p, now);
	if (diffDays(today, checkIn) > CALENDAR_MAX_AHEAD_DAYS) throw invalid('Check-in is too far ahead');
	const nights = validateStay(checkIn, checkOut);
	if (checkIn < today) throw invalid('Check-in cannot be in the past');

	if (!hold) {
		await db.insert(bookingHold).values({ id: holdId, propertyId: p.id, checkIn, checkOut, expiresAt, clientHash }).onConflictDoNothing();
		hold = await lockHold(db, p.id, holdId);
		// The id belongs to another property.
		if (!hold) throw notFound('Booking session');
		// A concurrent request may have created and booked it meanwhile.
		if (hold.result) return nothingHeld(hold.result.confirmationCode);
	}

	if (clientHash) {
		const [others] = await db
			.select({ rooms: sql<number>`coalesce(sum(${bookingHoldRoom.quantity}), 0)::int` })
			.from(bookingHoldRoom)
			.innerJoin(bookingHold, eq(bookingHold.id, bookingHoldRoom.holdId))
			.where(and(eq(bookingHold.propertyId, p.id), eq(bookingHold.clientHash, clientHash), gt(bookingHold.expiresAt, sql`now()`), ne(bookingHold.id, holdId)));
		if (others!.rooms + roomTypeIds.length > MAX_HELD_ROOMS_PER_CLIENT) {
			throw new DomainError('RATE_LIMITED', 'Too many rooms are being held from your network — try again in a few minutes');
		}
	}

	const quantities = new Map<string, number>();
	for (const typeId of [...roomTypeIds].sort()) quantities.set(typeId, (quantities.get(typeId) ?? 0) + 1);
	const types = await db
		.select()
		.from(roomType)
		.where(and(eq(roomType.propertyId, p.id), inArray(roomType.id, [...quantities.keys()])));
	const typeById = new Map(types.map((t) => [t.id, t]));
	if (typeById.size !== quantities.size) throw notFound('Room type');

	for (const [typeId, quantity] of quantities) {
		const type = typeById.get(typeId)!;
		const rows = await lockInventory(db, typeId, nights);
		const held = await heldByDate(db, [typeId], checkIn, checkOut, holdId);
		const days = rows.map((r) => ({ ...toDayInventory(r, type.baseRateCents), heldCount: held.get(`${typeId}|${r.date}`) ?? 0 }));
		const verdict = evaluateStay(days, nights);
		if (!verdict.bookable) throw conflict(verdict.message, { reason: verdict.reason, date: verdict.date });
		if (verdict.remaining < quantity) throw conflict(`Only ${verdict.remaining} left of ${type.name}`, { reason: 'SOLD_OUT' });
	}

	const previous = await db.delete(bookingHoldRoom).where(eq(bookingHoldRoom.holdId, holdId)).returning({ roomTypeId: bookingHoldRoom.roomTypeId });
	await db.insert(bookingHoldRoom).values([...quantities].map(([roomTypeId, quantity]) => ({ holdId, roomTypeId, quantity })));
	// clientHash follows the caller: otherwise holds made elsewhere could grow without counting towards anyone's cap.
	const [saved] = await db
		.update(bookingHold)
		.set({ checkIn, checkOut, clientHash, ...(hold.active ? {} : { expiresAt }) })
		.where(and(eq(bookingHold.id, holdId), eq(bookingHold.propertyId, p.id)))
		.returning({ expiresInSeconds: sql<number>`ceil(extract(epoch from ${bookingHold.expiresAt} - now()))::int` });

	return { expiresInSeconds: saved!.expiresInSeconds, renewed: !hold.active && previous.length > 0, bookedCode: null };
};
