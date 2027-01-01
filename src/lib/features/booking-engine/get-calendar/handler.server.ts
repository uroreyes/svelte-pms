import { and, eq } from 'drizzle-orm';
import { evaluateStay } from '$lib/shared/domain/availability';
import { addDays, diffDays, nightsOf } from '$lib/shared/domain/dates';
import { occupancyProblem } from '$lib/shared/domain/occupancy';
import { planNightPrice } from '$lib/shared/domain/pricing';
import { roomType } from '$lib/server/db/schema';
import type { PublicQueryHandler } from '$lib/server/cqrs/execute';
import { invalid, notFound } from '$lib/server/cqrs/errors';
import { readInventory } from '$lib/server/domain/inventory';
import { businessDate, loadPropertyBySlug } from '$lib/server/domain/property';
import { loadPlanDays, NO_DAYS, plansForTypes } from '$lib/server/domain/rate-plans';
import { CALENDAR_DAYS, CALENDAR_MAX_AHEAD_DAYS, type CalendarDay, type GetBookingCalendar } from './contract';

export const getBookingCalendar: PublicQueryHandler<typeof GetBookingCalendar> = async (input, { db, now }) => {
	const p = await loadPropertyBySlug(db, input.property);
	const today = businessDate(p, now);
	const from = input.from && input.from > today ? input.from : today;
	// Checked before any addDays: a year-9999 date would overflow into a 500.
	if (diffDays(today, from) > CALENDAR_MAX_AHEAD_DAYS) throw invalid(`The calendar is limited to ${CALENDAR_MAX_AHEAD_DAYS} days ahead`);
	const end = addDays(from, CALENDAR_DAYS);

	const types = await db.select().from(roomType).where(and(eq(roomType.propertyId, p.id), input.roomTypeId ? eq(roomType.id, input.roomTypeId) : undefined));
	if (input.roomTypeId && types.length === 0) throw notFound('Room type');
	const [inventory, plans] = await Promise.all([readInventory(db, p.id, from, end, undefined, { excludeHoldId: input.holdId }), plansForTypes(db, p.id, types)]);
	if (input.ratePlanId) {
		for (const [typeId, list] of plans) plans.set(typeId, list.filter((x) => x.id === input.ratePlanId));
		if (![...plans.values()].some((list) => list.length)) throw notFound('Rate plan');
	}
	const planDays = await loadPlanDays(db, [...plans.values()].flat().map((x) => x.id), from, end);

	const days: CalendarDay[] = nightsOf(from, end).map((date, i) => {
		const candidates = types.flatMap((t) => {
			const day = inventory.get(t.id)?.[i];
			// minLos is reported, not enforced: a one-night evaluation would reject any day with minLos > 1.
			if (!day || !evaluateStay([{ ...day, minLos: null }], [date]).bookable) return [];
			const party = { adults: input.adults ?? Math.min(2, t.maxAdults ?? t.maxOccupancy, t.maxOccupancy), children: input.children };
			if (occupancyProblem(t, party)) return [];
			return (plans.get(t.id) ?? []).flatMap((plan) => {
				const planDay = (planDays.get(plan.id ?? '') ?? NO_DAYS).get(date);
				if (planDay?.isClosed) return [];
				return [{ minLos: Math.max(1, day.minLos ?? 1, plan.minLos ?? 1), cents: planNightPrice(day.rateCents, plan, planDay, party) }];
			});
		});
		if (candidates.length === 0) return { date, open: false, fromCents: null, minLos: null };
		const minLos = Math.min(...candidates.map((c) => c.minLos));
		const fromCents = Math.min(...candidates.filter((c) => c.minLos === minLos).map((c) => c.cents));
		return { date, open: true, fromCents, minLos };
	});

	return { today, currency: p.currency, days };
};
