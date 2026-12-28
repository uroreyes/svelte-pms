import { describe, expect, it } from 'vitest';
import { folioTotals, refundableCents, reversedItemIds, splitByWeight, type LedgerPayment } from './folio';

describe('folio math', () => {
	it('Balance Due = Room + POS − Payments, with signed reversals', () => {
		const items = [{ totalCents: 11200 }, { totalCents: 2352 }, { totalCents: -2352 }];
		const payments = [{ amountCents: 5000 }, { amountCents: -1000 }];
		expect(folioTotals(items, payments)).toEqual({ totalChargesCents: 11200, totalPaymentsCents: 4000, balanceCents: 7200 });
	});

	it('identifies reversed items', () => {
		expect(reversedItemIds([{ reversesItemId: null }, { reversesItemId: 'a' }])).toEqual(new Set(['a']));
	});

	it('limits refunds to the unrefunded remainder and blocks after a void', () => {
		const pay: LedgerPayment = { id: 'p1', kind: 'PAYMENT', amountCents: 10000, relatedPaymentId: null };
		const refund: LedgerPayment = { id: 'r1', kind: 'REFUND', amountCents: -3000, relatedPaymentId: 'p1' };
		expect(refundableCents(pay, [pay])).toBe(10000);
		expect(refundableCents(pay, [pay, refund])).toBe(7000);
		expect(refundableCents(pay, [pay, { id: 'v', kind: 'VOID', amountCents: -10000, relatedPaymentId: 'p1' }])).toBe(0);
		expect(refundableCents(refund, [pay, refund])).toBe(0);
	});
});

describe('splitting a payment by weight', () => {
	it('adds up exactly, giving leftover cents to the largest remainders, lower index first', () => {
		const cases: [number, number[], number[]][] = [
			[100, [1, 1, 1], [34, 33, 33]],
			[0, [5, 5], [0, 0]],
			[15000, [10000, 20000], [5000, 10000]],
			[30000, [10000, 20000], [10000, 20000]],
			[700, [300], [700]],
			[500, [0, 0], [500, 0]]
		];
		for (const [amount, weights, shares] of cases) {
			expect(splitByWeight(amount, weights), `${amount} by ${weights.join(',')}`).toEqual(shares);
		}
	});
});
