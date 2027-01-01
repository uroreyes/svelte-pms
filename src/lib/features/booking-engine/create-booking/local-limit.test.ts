import { describe, expect, it } from 'vitest';
import { localBookingLimit } from './local-limit';

describe('localBookingLimit', () => {
	it('uses the setting on this computer', () => {
		for (const host of ['localhost', '127.0.0.1', '[::1]']) expect(localBookingLimit('50', host)).toBe(50);
		expect(localBookingLimit(' 1 ', 'localhost')).toBe(1);
	});

	it('ignores the setting on any other address', () => {
		for (const host of ['app.flowstackdigital.xyz', 'localhost.example.com', '192.168.1.5', '']) expect(localBookingLimit('50', host)).toBeNull();
	});

	it('keeps the normal limits when the setting is missing or not a whole number above zero', () => {
		for (const raw of [undefined, '', '0', '-5', '2.5', 'off', '99999']) expect(localBookingLimit(raw, 'localhost'), String(raw)).toBeNull();
	});
});
