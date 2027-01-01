/** Guest-facing wording and grouping of a stay's nightly price breakdown (pure, isomorphic). */
import { toDecimalString, type NightRate } from './money';
import type { ExtraCharge } from './pricing';

export interface StayLine {
	kind: 'BASE' | 'ALL_GUESTS' | 'EXTRA_ADULTS' | 'EXTRA_CHILDREN';
	/** Additional guests; 0 on BASE / ALL_GUESTS. */
	guests: number;
	/** Per guest per night on extras; on BASE / ALL_GUESTS the nightly amount, 0 when nights differ. */
	unitCents: number;
	nights: number;
	amountCents: number;
}

type Money = (cents: number) => string;

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const nightsText = (count: number): string => plural(count, 'night', 'nights');
const adultsText = (count: number): string => plural(count, 'additional adult', 'additional adults');
const childrenText = (count: number): string => plural(count, 'additional child', 'additional children');

function roomLine(kind: 'BASE' | 'ALL_GUESTS', amounts: readonly number[]): StayLine[] {
	const first = amounts[0];
	if (first === undefined) return [];
	const unitCents = amounts.every((a) => a === first) ? first : 0;
	return [{ kind, guests: 0, unitCents, nights: amounts.length, amountCents: amounts.reduce((s, a) => s + a, 0) }];
}

function extraLines(kind: 'EXTRA_ADULTS' | 'EXTRA_CHILDREN', extras: readonly { guests: number; unitCents: number }[]): StayLine[] {
	const lines = new Map<string, StayLine>();
	for (const { guests, unitCents } of extras) {
		if (guests <= 0) continue;
		const key = `${guests}:${unitCents}`;
		const nights = (lines.get(key)?.nights ?? 0) + 1;
		lines.set(key, { kind, guests, unitCents, nights, amountCents: guests * unitCents * nights });
	}
	return [...lines.values()];
}

/** Line amounts add up to the sum of `rateCents`. Nights without a breakdown are one "Room rate" line. */
export function stayLines(nights: readonly NightRate[]): StayLine[] {
	return [
		...roomLine('BASE', nights.flatMap((n) => (n.baseCents == null ? [] : [n.baseCents]))),
		...roomLine('ALL_GUESTS', nights.flatMap((n) => (n.baseCents == null ? [n.rateCents] : []))),
		...extraLines('EXTRA_ADULTS', nights.map((n) => ({ guests: n.extraAdults ?? 0, unitCents: n.extraAdultCents ?? 0 }))),
		...extraLines('EXTRA_CHILDREN', nights.map((n) => ({ guests: n.extraChildren ?? 0, unitCents: n.extraChildCents ?? 0 })))
	];
}

/** Taxes on top of the nightly prices; taxes already inside them are not counted. */
export function addedTaxCents(nights: readonly NightRate[], totalCents: number): number {
	return totalCents - nights.reduce((s, n) => s + n.rateCents, 0);
}

export function stayLineLabel(line: StayLine, money: Money): string {
	const nights = nightsText(line.nights);
	switch (line.kind) {
		case 'BASE':
			return `Base rate, ${nights}`;
		case 'ALL_GUESTS':
			return `Room rate, ${nights}`;
		case 'EXTRA_ADULTS':
			return `${adultsText(line.guests)} × ${money(line.unitCents)} × ${nights}`;
		case 'EXTRA_CHILDREN':
			return `${childrenText(line.guests)} × ${money(line.unitCents)} × ${nights}`;
	}
}

/** Short nightly summary of the additional guests; '' when there are none. */
export function extrasText(x: Partial<Record<keyof ExtraCharge, number | null>> | undefined, money: Money): string {
	const part = (count: number, unitCents: number, text: (n: number) => string): string[] => {
		if (count <= 0) return [];
		return [`${text(count)} (${unitCents === 0 ? 'no extra charge' : `+${money(count * unitCents)} a night`})`];
	};
	return [
		...part(x?.extraAdults ?? 0, x?.extraAdultCents ?? 0, adultsText),
		...part(x?.extraChildren ?? 0, x?.extraChildCents ?? 0, childrenText)
	].join(', ');
}

/** Suffix of a night's immutable folio description; plain decimals because posting has no currency. */
export function folioNightText(night: NightRate): string {
	if (night.baseCents == null) return '';
	const part = (count: number, unitCents: number, text: (n: number) => string): string[] =>
		count > 0 ? [`${text(count)} × ${toDecimalString(unitCents)}`] : [];
	const extras = [
		...part(night.extraAdults ?? 0, night.extraAdultCents ?? 0, adultsText),
		...part(night.extraChildren ?? 0, night.extraChildCents ?? 0, childrenText)
	];
	return extras.length ? ` · base rate ${toDecimalString(night.baseCents)} + ${extras.join(' + ')}` : '';
}
