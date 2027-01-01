import { and, eq, inArray } from 'drizzle-orm';
import { nightsOf } from '$lib/shared/domain/dates';
import { quoteStay, type NightRate } from '$lib/shared/domain/money';
import { occupancyProblem } from '$lib/shared/domain/occupancy';
import { evaluatePlan, planNight, type NightPrice, type Party, type PlanTerms } from '$lib/shared/domain/pricing';
import { bookedPlan, loadPlanDays, NO_DAYS, resolvePlan } from '$lib/server/domain/rate-plans';
import { loadTaxRules } from '$lib/server/domain/taxes';
import { reservation, reservationNight, roomType } from '$lib/server/db/schema';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import { conflict, invalid, notFound } from '$lib/server/cqrs/errors';
import { correctRoomNights, liveRoomItems, lockReservationFolios } from '$lib/server/domain/folio';
import { enqueueAri } from '$lib/server/domain/outbox';
import { businessDate, loadProperty } from '$lib/server/domain/property';
import { lockReservation, moveInventory, validateStay } from '$lib/server/domain/reservations';
import { lockAssignableUnit } from '$lib/server/domain/rooms';
import type { ModifyReservation } from './contract';

/** Price of a night whose base rate is fixed: only the plan's current charges for additional guests apply. */
function withExtras(baseCents: number, plan: PlanTerms, party: Party): NightPrice {
	return planNight(baseCents, { ...plan, adjustmentKind: 'NONE' }, undefined, party);
}

/** Booked base rate of a night. Nights without a breakdown: the rate minus what the old party's extras cost today. */
function bookedBase(night: NightRate, plan: PlanTerms, oldParty: Party): number {
	return night.baseCents ?? Math.max(0, night.rateCents - withExtras(0, plan, oldParty).rateCents);
}

/**
 * Change dates / room type / party while keeping the confirmation code.
 * Kept nights keep their booked rate unless `repriceExisting`; a room-type change re-prices everything.
 * In-house guests may only change their departure date and party (room changes → move-room). Their party change
 * keeps the booked base rate and recomputes only the extras; nights already on the bill are voided and posted again.
 * Nights charged on a settled folio are never re-priced.
 */
export const modifyReservation: CommandHandler<typeof ModifyReservation> = async (input, { db, actor, now }) => {
	const p = await loadProperty(db, actor.propertyId);
	const today = businessDate(p, now);
	const res = await lockReservation(db, actor.propertyId, input.reservationId);
	if (res.status !== 'CONFIRMED' && res.status !== 'CHECKED_IN') throw conflict(`A ${res.status} reservation cannot be modified`);

	const next = {
		checkIn: input.checkIn ?? res.checkIn,
		checkOut: input.checkOut ?? res.checkOut,
		roomTypeId: input.roomTypeId ?? res.roomTypeId,
		adults: input.adults ?? res.adults,
		children: input.children ?? res.children
	};
	const typeChanged = next.roomTypeId !== res.roomTypeId;
	const [type] = await db
		.select()
		.from(roomType)
		.where(and(eq(roomType.id, next.roomTypeId), eq(roomType.propertyId, actor.propertyId)));
	if (!type) throw notFound('Room type');
	// A kept plan is not checked again: after a room move it belongs to another type, or it was disabled since.
	// Before arrival, a booking without a plan takes the default one.
	const requestedPlanId = input.ratePlanId ?? (typeChanged ? null : res.ratePlanId);
	const keepsPlan = !typeChanged && requestedPlanId === res.ratePlanId && (requestedPlanId !== null || res.status === 'CHECKED_IN');
	const plan = keepsPlan ? await bookedPlan(db, actor.propertyId, type, res.ratePlanId) : await resolvePlan(db, actor.propertyId, type.id, requestedPlanId);
	const planChanged = (plan.id ?? null) !== (res.ratePlanId ?? null);
	const partyChanged = next.adults !== res.adults || next.children !== res.children;
	const arrivalChanged = next.checkIn !== res.checkIn;

	if (res.status === 'CHECKED_IN') {
		if (arrivalChanged || typeChanged || planChanged) throw invalid('For in-house guests only the departure date and party can change — use Room move to change rooms');
		if (next.checkOut <= today) throw conflict('Departure must be after today — use early departure at check-out instead');
	} else if (arrivalChanged && next.checkIn < today) {
		throw invalid('Arrival cannot be moved into the past');
	}
	// Lock order: reservation → folios → room / inventory.
	const folios = res.status === 'CHECKED_IN' ? await lockReservationFolios(db, res.id) : [];
	const liveItems = res.status === 'CHECKED_IN' ? await liveRoomItems(db, res.id) : [];
	const openFolioIds = new Set(folios.filter((f) => f.status === 'OPEN').map((f) => f.id));
	const settledItems = liveItems.filter((i) => !openFolioIds.has(i.folioId));
	const settledDates = new Set(settledItems.map((i) => i.serviceDate));

	const newNights = validateStay(next.checkIn, next.checkOut);
	const oldNights = nightsOf(res.checkIn, res.checkOut);

	const party: Party = { adults: next.adults, children: next.children };
	// A date, plan or re-price change of a booking made before the limit was lowered still passes.
	const problem = typeChanged || partyChanged ? occupancyProblem(type, party) : null;
	if (problem) throw invalid(`${type.name}: ${problem}`);

	const removed = oldNights.filter((d) => !newNights.includes(d));
	const posted = new Set(liveItems.map((i) => i.serviceDate));
	const charged = removed.filter((d) => posted.has(d));
	if (charged.length > 0) throw conflict(`Room charges are already posted for ${charged.join(', ')} — void them first`);

	const roomUnitId = typeChanged ? null : res.roomUnitId;
	if (roomUnitId && (arrivalChanged || next.checkOut !== res.checkOut)) {
		await lockAssignableUnit(db, { ...res, ...next }, roomUnitId);
	}

	// Date prices and closures of a plan are about its own room type; after a room move they no longer apply.
	const planDays = plan.roomTypeId === type.id ? ((await loadPlanDays(db, [plan.id], next.checkIn, next.checkOut)).get(plan.id ?? '') ?? NO_DAYS) : NO_DAYS;
	const addedNights = newNights.filter((d) => !oldNights.includes(d));
	const planVerdict = evaluatePlan(plan, planDays, typeChanged || planChanged || arrivalChanged ? newNights : addedNights);
	if (!planVerdict.ok && (planVerdict.reason === 'PLAN_CLOSED' || arrivalChanged || typeChanged || planChanged)) throw conflict(planVerdict.message, { reason: planVerdict.reason });

	const dayRates = await moveInventory(
		db,
		actor.propertyId,
		{ roomTypeId: res.roomTypeId, nights: oldNights },
		{ roomTypeId: next.roomTypeId, nights: newNights },
		{ enforceMinLos: arrivalChanged || typeChanged }
	);
	const price = (date: string): NightPrice => planNight(dayRates.get(date)!, plan, planDays.get(date), party);

	// Rate snapshot: drop removed nights, add new ones at today's rate, optionally re-price kept ones.
	if (removed.length > 0) {
		await db.delete(reservationNight).where(and(eq(reservationNight.reservationId, res.id), inArray(reservationNight.date, removed)));
	}
	const added = addedNights;
	if (added.length > 0) {
		await db.insert(reservationNight).values(added.map((date) => ({ reservationId: res.id, date, ...price(date) })));
	}
	const reprice = input.repriceExisting || typeChanged || planChanged || partyChanged;
	const repriced = reprice ? newNights.filter((d) => !added.includes(d) && !settledDates.has(d)) : [];
	if (repriced.length > 0) {
		const keepBase = res.status === 'CHECKED_IN' && !input.repriceExisting;
		const oldParty: Party = { adults: res.adults, children: res.children };
		const booked = await db
			.select()
			.from(reservationNight)
			.where(and(eq(reservationNight.reservationId, res.id), inArray(reservationNight.date, repriced)));
		for (const night of booked) {
			await db
				.update(reservationNight)
				.set(keepBase ? withExtras(bookedBase(night, plan, oldParty), plan, party) : price(night.date))
				.where(and(eq(reservationNight.reservationId, res.id), eq(reservationNight.date, night.date)));
		}
	}
	const taxRules = await loadTaxRules(db, p);
	const nights = await db.select({ date: reservationNight.date, rateCents: reservationNight.rateCents }).from(reservationNight).where(eq(reservationNight.reservationId, res.id));
	// Nights on a settled folio count as they were charged, whatever the party is now.
	const settledCents = settledItems.reduce((s, i) => s + i.totalCents, 0);
	const quotedTotalCents = settledCents + quoteStay(nights.filter((n) => !settledDates.has(n.date)), taxRules, next.adults + next.children).totalCents;

	await db
		.update(reservation)
		.set({ ...next, roomUnitId, ratePlanId: plan.id, quotedTotalCents })
		.where(eq(reservation.id, res.id));
	if (res.status === 'CHECKED_IN') {
		await correctRoomNights(db, { reservation: { ...res, ...next }, folios, dates: repriced, taxRules, staffUserId: actor.userId });
	}

	await enqueueAri(db, p.id, res.roomTypeId, res.checkIn, res.checkOut);
	if (typeChanged || arrivalChanged || next.checkOut !== res.checkOut) await enqueueAri(db, p.id, next.roomTypeId, next.checkIn, next.checkOut);
	return { reservationId: res.id, quotedTotalCents };
};
