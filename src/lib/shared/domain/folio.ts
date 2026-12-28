import type { Cents } from './money';

export interface LedgerItem {
	id: string;
	totalCents: Cents;
	reversesItemId: string | null;
}

export interface LedgerPayment {
	id: string;
	kind: 'PAYMENT' | 'REFUND' | 'VOID';
	amountCents: Cents;
	relatedPaymentId: string | null;
}

export interface FolioTotals {
	totalChargesCents: Cents;
	totalPaymentsCents: Cents;
	balanceCents: Cents;
}

/** Balance Due = Charges − Payments. Reversal rows are signed, so plain sums are correct. */
export function folioTotals(items: readonly Pick<LedgerItem, 'totalCents'>[], payments: readonly Pick<LedgerPayment, 'amountCents'>[]): FolioTotals {
	const totalChargesCents = items.reduce((s, i) => s + i.totalCents, 0);
	const totalPaymentsCents = payments.reduce((s, p) => s + p.amountCents, 0);
	return { totalChargesCents, totalPaymentsCents, balanceCents: totalChargesCents - totalPaymentsCents };
}

/** IDs of items that have been reversed (voided / transferred out). */
export function reversedItemIds(items: readonly Pick<LedgerItem, 'reversesItemId'>[]): Set<string> {
	return new Set(items.flatMap((i) => (i.reversesItemId ? [i.reversesItemId] : [])));
}

/** How much of an original payment can still be refunded. */
export function refundableCents(payment: LedgerPayment, all: readonly LedgerPayment[]): Cents {
	if (payment.kind !== 'PAYMENT') return 0;
	const related = all.filter((p) => p.relatedPaymentId === payment.id);
	if (related.some((p) => p.kind === 'VOID')) return 0;
	const refunded = related.filter((p) => p.kind === 'REFUND').reduce((s, p) => s - p.amountCents, 0);
	return Math.max(0, payment.amountCents - refunded);
}

/**
 * Splits an amount in proportion to the weights (largest remainder, ties to the lower index), so shares add up exactly.
 * All-zero weights put everything on the first share.
 */
export function splitByWeight(amountCents: Cents, weights: readonly number[]): Cents[] {
	const total = weights.reduce((s, w) => s + BigInt(w), 0n);
	if (total === 0n) return weights.map((_, i) => (i === 0 ? amountCents : 0));

	const exact = weights.map((w, index) => {
		const product = BigInt(amountCents) * BigInt(w);
		return { index, floor: Number(product / total), remainder: product % total };
	});
	const leftover = amountCents - exact.reduce((s, e) => s + e.floor, 0);
	const roundedUp = new Set(
		[...exact]
			.sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1))
			.slice(0, leftover)
			.map((e) => e.index)
	);
	return exact.map((e) => e.floor + (roundedUp.has(e.index) ? 1 : 0));
}
