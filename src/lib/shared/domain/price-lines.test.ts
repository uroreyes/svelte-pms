import { describe, expect, it } from 'vitest';
import { formatMoney, quoteStay, type NightRate } from './money';
import { extrasText, folioNightText, stayLineLabel, stayLines } from './price-lines';
import type { TaxRule } from './tax';

const money = (c: number) => formatMoney(c);
const night = (p: Partial<NightRate> = {}): NightRate => ({
	date: '2026-12-04',
	rateCents: 14_000,
	baseCents: 9500,
	extraAdults: 1,
	extraAdultCents: 2500,
	extraChildren: 2,
	extraChildCents: 1000,
	...p
});
const old: NightRate = { date: '2026-12-03', rateCents: 9000 };
const sum = (values: readonly number[]) => values.reduce((s, v) => s + v, 0);

describe('stay price lines', () => {
	it('lists base rate then additional guests, adding up to the nightly prices', () => {
		const nights = [night(), night(), night()];
		const lines = stayLines(nights);
		expect(lines).toEqual([
			{ kind: 'BASE', guests: 0, unitCents: 9500, nights: 3, amountCents: 28_500 },
			{ kind: 'EXTRA_ADULTS', guests: 1, unitCents: 2500, nights: 3, amountCents: 7500 },
			{ kind: 'EXTRA_CHILDREN', guests: 2, unitCents: 1000, nights: 3, amountCents: 6000 }
		]);
		expect(sum(lines.map((l) => l.amountCents))).toBe(sum(nights.map((n) => n.rateCents)));
		expect(lines.map((l) => stayLineLabel(l, money))).toEqual([
			'Base rate, 3 nights',
			'1 additional adult × $25.00 × 3 nights',
			'2 additional children × $10.00 × 3 nights'
		]);
	});

	it('splits extras whose unit charge differs between nights', () => {
		const lines = stayLines([night({ extraChildren: 0, rateCents: 12_000 }), night({ extraChildren: 0, extraAdultCents: 3000, rateCents: 12_500 })]);
		expect(lines.map((l) => stayLineLabel(l, money))).toEqual([
			'Base rate, 2 nights',
			'1 additional adult × $25.00 × 1 night',
			'1 additional adult × $30.00 × 1 night'
		]);
	});

	it('shows nights without a breakdown as one room rate line', () => {
		const nights = [old, night()];
		const lines = stayLines(nights);
		expect(lines.map((l) => l.kind)).toEqual(['BASE', 'ALL_GUESTS', 'EXTRA_ADULTS', 'EXTRA_CHILDREN']);
		expect(stayLineLabel(lines[1]!, money)).toBe('Room rate, 1 night');
		expect(sum(lines.map((l) => l.amountCents))).toBe(23_000);
		expect(stayLines([{ ...old, baseCents: null }])).toEqual([{ kind: 'ALL_GUESTS', guests: 0, unitCents: 9000, nights: 1, amountCents: 9000 }]);
	});

	it('keeps additional guests that cost nothing', () => {
		const lines = stayLines([night({ rateCents: 9500, extraAdultCents: 0, extraChildren: 0 })]);
		expect(lines[1]).toEqual({ kind: 'EXTRA_ADULTS', guests: 1, unitCents: 0, nights: 1, amountCents: 0 });
	});

	it('adds up to the total under a price-inclusive tax', () => {
		const vat: TaxRule = { id: null, name: 'VAT', kind: 'PERCENT', rateBp: 1200, amountCents: 0, appliesTo: 'ALL', inclusive: true };
		const nights = [night({ rateCents: 13_500, baseCents: 10_000, extraChildren: 1 })];
		const quote = quoteStay(nights, [vat], 6);
		expect(quote).toMatchObject({ subtotalCents: 12_054, taxCents: 1446, totalCents: 13_500 });
		expect(sum(stayLines(nights).map((l) => l.amountCents))).toBe(13_500);
	});
});

describe('extras text', () => {
	it('shows the nightly amount per kind of guest', () => {
		expect(extrasText(night(), money)).toBe('1 additional adult (+$25.00 a night), 2 additional children (+$20.00 a night)');
		expect(extrasText(night({ extraAdultCents: 0, extraChildren: 0 }), money)).toBe('1 additional adult (no extra charge)');
	});

	it('is empty without additional guests', () => {
		expect(extrasText(undefined, money)).toBe('');
		expect(extrasText(old, money)).toBe('');
		expect(extrasText(night({ extraAdults: 0, extraChildren: 0 }), money)).toBe('');
	});
});

describe('folio night text', () => {
	it('spells out the base rate and extras in plain decimals', () => {
		expect(folioNightText(night())).toBe(' · base rate 95.00 + 1 additional adult × 25.00 + 2 additional children × 10.00');
	});

	it('is empty without a breakdown or without extras', () => {
		expect(folioNightText(old)).toBe('');
		expect(folioNightText(night({ extraAdults: 0, extraChildren: 0 }))).toBe('');
	});
});
