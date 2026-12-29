import { describe, expect, it } from 'vitest';
import { bankDetailRows, normalizeReference, paymentQrPath, transferInstructions } from './transfer';

const QR_GCASH = { id: 'qr-gcash', channel: 'GCASH' as const };
const QR_BANK = { id: 'qr-bank', channel: 'BANK' as const };

describe('transferInstructions', () => {
	it('is null when the payment inbox is blank', () => {
		expect(
			transferInstructions({ paymentEmail: '  ', bankDetails: 'BDO 123', qrs: [QR_GCASH, QR_BANK] })
		).toBeNull();
	});

	it('is null when no channel is usable', () => {
		expect(transferInstructions({ paymentEmail: 'pay@hotel.test', bankDetails: ' ', qrs: [] })).toBeNull();
	});

	it('offers GCash only when it has a QR', () => {
		expect(
			transferInstructions({ paymentEmail: 'pay@hotel.test', bankDetails: '', qrs: [QR_GCASH] })
		).toEqual({
			email: 'pay@hotel.test',
			options: [{ channel: 'GCASH', qrId: 'qr-gcash', details: null }]
		});
	});

	it('does not offer GCash without a QR even when bank text exists', () => {
		expect(
			transferInstructions({ paymentEmail: 'pay@hotel.test', bankDetails: 'BDO 123', qrs: [] })
		).toEqual({
			email: 'pay@hotel.test',
			options: [{ channel: 'BANK', qrId: null, details: 'BDO 123' }]
		});
	});

	it('offers bank with its QR and trimmed text, and orders GCASH first', () => {
		expect(
			transferInstructions({
				paymentEmail: ' pay@hotel.test ',
				bankDetails: '  BDO 123  ',
				qrs: [QR_BANK, QR_GCASH]
			})
		).toEqual({
			email: 'pay@hotel.test',
			options: [
				{ channel: 'GCASH', qrId: 'qr-gcash', details: null },
				{ channel: 'BANK', qrId: 'qr-bank', details: 'BDO 123' }
			]
		});
	});

	it('offers bank with a QR and no text as a QR-only option', () => {
		expect(
			transferInstructions({ paymentEmail: 'pay@hotel.test', bankDetails: '  ', qrs: [QR_BANK] })
		).toEqual({
			email: 'pay@hotel.test',
			options: [{ channel: 'BANK', qrId: 'qr-bank', details: null }]
		});
	});
});

describe('normalizeReference', () => {
	it('strips whitespace and uppercases', () => {
		expect(normalizeReference(' 90 1a ')).toBe('901A');
		expect(normalizeReference('ab\tc\n12')).toBe('ABC12');
	});

	it('strips - _ / so separated and plain spellings match', () => {
		expect(normalizeReference('1234-5678')).toBe('12345678');
		expect(normalizeReference('ab_12/cd - 34')).toBe('AB12CD34');
	});
});

describe('paymentQrPath', () => {
	it('builds the base-less public QR path', () => {
		expect(paymentQrPath('grand-hotel', 'abc-123')).toBe(
			'/api/public/payment-qr?property=grand-hotel&id=abc-123'
		);
	});
});

describe('bankDetailRows', () => {
	it('splits "Label: value" lines and keeps other lines whole', () => {
		expect(bankDetailRows('Bank: BDO\r\n\n Account number: 0012 3456 \nSavings account')).toEqual([
			{ label: 'Bank', value: 'BDO' },
			{ label: 'Account number', value: '0012 3456' },
			{ label: null, value: 'Savings account' }
		]);
	});

	it('does not split on a colon without a following space', () => {
		expect(bankDetailRows('Open 09:00')).toEqual([{ label: null, value: 'Open 09:00' }]);
	});
});
