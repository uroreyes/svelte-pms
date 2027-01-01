import { describe, expect, it } from 'vitest';
import { evaluatePlan, extraCharge, extraGuests, planNight, planNightPrice, priceNights, type PlanTerms } from './pricing';

const plan = (p: Partial<PlanTerms> = {}): PlanTerms => ({
	id: 'p',
	name: 'Flex',
	adjustmentKind: 'NONE',
	adjustmentValue: 0,
	includedOccupancy: 2,
	extraAdultCents: 2500,
	extraChildCents: 1000,
	minLos: null,
	...p
});

describe('rate plan pricing', () => {
	it('derives from the day rate by percent or fixed amount', () => {
		expect(planNightPrice(10_000, plan({ adjustmentKind: 'PERCENT', adjustmentValue: -1500 }), undefined, { adults: 2, children: 0 })).toBe(8500);
		expect(planNightPrice(10_000, plan({ adjustmentKind: 'FIXED', adjustmentValue: 1800 }), undefined, { adults: 1, children: 0 })).toBe(11_800);
		expect(planNightPrice(1000, plan({ adjustmentKind: 'FIXED', adjustmentValue: -5000 }), undefined, { adults: 1, children: 0 })).toBe(0);
	});

	it('a per-date plan override replaces the derived base', () => {
		expect(planNightPrice(10_000, plan({ adjustmentKind: 'PERCENT', adjustmentValue: -1500 }), { rateOverrideCents: 7000, isClosed: false }, { adults: 2, children: 0 })).toBe(7000);
	});

	it('charges extra guests above included occupancy (adults fill it first)', () => {
		expect(extraGuests(2, { adults: 3, children: 1 })).toEqual({ adults: 1, children: 1 });
		expect(extraGuests(2, { adults: 1, children: 2 })).toEqual({ adults: 0, children: 1 });
		expect(planNightPrice(10_000, plan(), undefined, { adults: 3, children: 1 })).toBe(10_000 + 2500 + 1000);
	});

	it('enforces plan stop-sell and minimum stay', () => {
		const days = new Map([['2026-12-05', { rateOverrideCents: null, isClosed: true }]]);
		expect(evaluatePlan(plan(), days, ['2026-12-04', '2026-12-05'])).toMatchObject({ ok: false, reason: 'PLAN_CLOSED' });
		expect(evaluatePlan(plan({ minLos: 3 }), new Map(), ['2026-12-04', '2026-12-05'])).toMatchObject({ ok: false, reason: 'PLAN_MIN_LOS' });
		expect(evaluatePlan(plan(), new Map(), ['2026-12-04'])).toEqual({ ok: true });
	});
});

describe('additional-person charges', () => {
	const terms = plan({ includedOccupancy: 4 });

	it('adds a per-guest charge above the included count, adults filling it first', () => {
		const cases = [
			{ adults: 3, children: 0, extraAdults: 0, extraChildren: 0, rateCents: 10_000 },
			{ adults: 4, children: 0, extraAdults: 0, extraChildren: 0, rateCents: 10_000 },
			{ adults: 5, children: 0, extraAdults: 1, extraChildren: 0, rateCents: 12_500 },
			{ adults: 6, children: 0, extraAdults: 2, extraChildren: 0, rateCents: 15_000 },
			{ adults: 4, children: 1, extraAdults: 0, extraChildren: 1, rateCents: 11_000 },
			{ adults: 3, children: 2, extraAdults: 0, extraChildren: 1, rateCents: 11_000 },
			{ adults: 5, children: 1, extraAdults: 1, extraChildren: 1, rateCents: 13_500 }
		];
		for (const { adults, children, ...expected } of cases) {
			const night = planNight(10_000, terms, undefined, { adults, children });
			expect(night, `${adults}a+${children}c`).toEqual({ baseCents: 10_000, extraAdultCents: 2500, extraChildCents: 1000, ...expected });
			expect(night.rateCents).toBe(night.baseCents + night.extraAdults * night.extraAdultCents + night.extraChildren * night.extraChildCents);
		}
	});

	it('keeps the counts when the charges are zero', () => {
		const free = plan({ includedOccupancy: 4, extraAdultCents: 0, extraChildCents: 0 });
		expect(extraCharge(free, { adults: 5, children: 1 })).toEqual({ extraAdults: 1, extraAdultCents: 0, extraChildren: 1, extraChildCents: 0 });
		expect(planNight(10_000, free, undefined, { adults: 5, children: 1 }).rateCents).toBe(10_000);
	});

	it('never lets a negative fixed adjustment push the base below zero', () => {
		const cheap = plan({ includedOccupancy: 4, adjustmentKind: 'FIXED', adjustmentValue: -20_000 });
		expect(planNight(10_000, cheap, undefined, { adults: 5, children: 0 })).toMatchObject({ baseCents: 0, rateCents: 2500 });
	});

	it('prices every night with its breakdown', () => {
		expect(priceNights([{ date: '2026-12-04', rateCents: 10_000 }], terms, new Map(), { adults: 5, children: 0 })).toEqual([
			{ date: '2026-12-04', baseCents: 10_000, extraAdults: 1, extraAdultCents: 2500, extraChildren: 0, extraChildCents: 1000, rateCents: 12_500 }
		]);
	});
});
