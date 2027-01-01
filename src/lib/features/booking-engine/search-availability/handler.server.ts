import { asc, eq } from 'drizzle-orm';
import { evaluateStay } from '$lib/shared/domain/availability';
import { nightsOf } from '$lib/shared/domain/dates';
import { depositCentsFor, formatMoney, quoteStay } from '$lib/shared/domain/money';
import { occupancyProblem } from '$lib/shared/domain/occupancy';
import { evaluatePlan, priceNights } from '$lib/shared/domain/pricing';
import { applicableRules, describeRule } from '$lib/shared/domain/tax';
import { roomType } from '$lib/server/db/schema';
import type { PublicQueryHandler } from '$lib/server/cqrs/execute';
import { invalid } from '$lib/server/cqrs/errors';
import { readInventory } from '$lib/server/domain/inventory';
import { businessDate, loadPropertyBySlug } from '$lib/server/domain/property';
import { loadPlanDays, NO_DAYS, plansForTypes } from '$lib/server/domain/rate-plans';
import { validateStay } from '$lib/server/domain/reservations';
import { loadTaxRules } from '$lib/server/domain/taxes';
import { loadTransferInstructions } from '../transfer.server';
import type { AvailabilityOffer, SearchAvailability } from './contract';

export const searchAvailability: PublicQueryHandler<typeof SearchAvailability> = async (input, { db, now }) => {
	const p = await loadPropertyBySlug(db, input.property);
	if (input.checkIn < businessDate(p, now)) throw invalid('Check-in cannot be in the past');
	const nights = validateStay(input.checkIn, input.checkOut);
	const types = await db.select().from(roomType).where(eq(roomType.propertyId, p.id)).orderBy(asc(roomType.baseRateCents));
	const [inventory, plans, taxRules] = await Promise.all([readInventory(db, p.id, input.checkIn, input.checkOut, undefined, { excludeHoldId: input.holdId }), plansForTypes(db, p.id, types), loadTaxRules(db, p)]);
	const planDays = await loadPlanDays(db, [...plans.values()].flat().map((x) => x.id), input.checkIn, input.checkOut);
	const party = { adults: input.adults, children: input.children };
	const guests = input.adults + input.children;
	const money = (c: number) => formatMoney(c, p.currency);

	const offers: AvailabilityOffer[] = types.flatMap((t) => {
		const days = inventory.get(t.id) ?? [];
		const verdict = evaluateStay(days, nights);
		const problem = occupancyProblem(t, party);
		const fits = !problem;
		return (plans.get(t.id) ?? []).map((plan) => {
			const pd = planDays.get(plan.id ?? '') ?? NO_DAYS;
			const priced = priceNights(days, plan, pd, party);
			const pv = evaluatePlan(plan, pd, nights);
			const bookable = fits && verdict.bookable && pv.ok;
			const reason = !fits ? 'OCCUPANCY' : !verdict.bookable ? verdict.reason : !pv.ok ? pv.reason : null;
			const message = problem ? problem : !verdict.bookable ? verdict.message : !pv.ok ? pv.message : null;
			return {
				key: `${t.id}:${plan.id ?? 'std'}`,
				roomTypeId: t.id,
				ratePlanId: plan.id,
				name: t.name,
				plan: { name: plan.name, description: plan.description, refundable: plan.refundable, freeCancellationDays: plan.freeCancellationDays, breakfastIncluded: plan.breakfastIncluded, includedOccupancy: plan.includedOccupancy, extraAdultCents: plan.extraAdultCents, extraChildCents: plan.extraChildCents },
				maxOccupancy: t.maxOccupancy,
				maxAdults: t.maxAdults,
				maxChildren: t.maxChildren,
				amenities: t.amenities,
				bookable,
				unavailableReason: reason,
				message,
				fewLeft: verdict.bookable && verdict.remaining <= 3 ? verdict.remaining : null,
				maxRooms: verdict.bookable ? Math.min(5, verdict.remaining) : 0,
				quote: quoteStay(priced, taxRules, guests),
				depositCents: depositCentsFor(priced, taxRules, guests)
			};
		});
	});

	return {
		property: {
			name: p.name,
			currency: p.currency,
			taxNotes: applicableRules(taxRules, 'ROOM').map((r) => `${r.name} ${describeRule(r, money)}`),
			transfer: await loadTransferInstructions(db, p)
		},
		checkIn: input.checkIn,
		checkOut: input.checkOut,
		nights: nightsOf(input.checkIn, input.checkOut).length,
		party,
		offers
	};
};
