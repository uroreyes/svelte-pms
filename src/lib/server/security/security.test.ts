import { describe, expect, it } from 'vitest';
import { signBody, verifySignature } from './hmac';
import { isPrivateAddress } from './safe-url';
import {
	clearLoginAttempts,
	LOCKOUT_ATTEMPTS,
	LOCKOUT_MS,
	rateLimit,
	takeLoginAttempt
} from './rate-limit';
import { hashPassword, verifyPassword } from '../auth/password';

describe('security primitives', () => {
	it('verifies HMAC signatures in constant time and rejects tampering', () => {
		const secret = 'x'.repeat(40);
		const body = '{"event":"NEW"}';
		const sig = signBody(body, secret);
		expect(verifySignature(body, sig, secret)).toBe(true);
		expect(verifySignature(body + ' ', sig, secret)).toBe(false);
		expect(verifySignature(body, null, secret)).toBe(false);
		expect(verifySignature(body, 'sha256=00', secret)).toBe(false);
	});

	it('flags private / reserved addresses for the SSRF guard', () => {
		for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0']) {
			expect(isPrivateAddress(ip), ip).toBe(true);
		}
		for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) expect(isPrivateAddress(ip), ip).toBe(false);
	});

	it('rate limits per key and window', () => {
		const key = `t-${Math.random()}`;
		expect([1, 2, 3].map(() => rateLimit(key, 2, 1000, 0))).toEqual([true, true, false]);
		expect(rateLimit(key, 2, 1000, 2000)).toBe(true);
	});

	it('locks a key for 15 minutes from the 10th login attempt', () => {
		const key = `l-${Math.random()}`;
		const tenth = 60_000;
		const first = Array.from({ length: LOCKOUT_ATTEMPTS - 1 }, () => takeLoginAttempt(key, 0));
		expect([...first, takeLoginAttempt(key, tenth)]).toEqual(Array(10).fill(true));
		expect(takeLoginAttempt(key, tenth)).toBe(false);
		// refused attempts do not extend the lock
		expect(takeLoginAttempt(key, tenth + LOCKOUT_MS - 1000)).toBe(false);
		expect(takeLoginAttempt(key, tenth + LOCKOUT_MS)).toBe(true);
	});

	it('clears the login count for one key only', () => {
		const a = `a-${Math.random()}`;
		const b = `b-${Math.random()}`;
		for (let i = 0; i < LOCKOUT_ATTEMPTS; i++) {
			takeLoginAttempt(a, 0);
			takeLoginAttempt(b, 0);
		}
		clearLoginAttempts(a);
		expect(takeLoginAttempt(a, 0)).toBe(true);
		expect(takeLoginAttempt(b, 0)).toBe(false);
	});

	it('hashes passwords with scrypt and verifies', async () => {
		const hash = await hashPassword('correct horse');
		expect(hash.startsWith('scrypt$')).toBe(true);
		expect(await verifyPassword('correct horse', hash)).toBe(true);
		expect(await verifyPassword('wrong', hash)).toBe(false);
		expect(await verifyPassword('x', 'garbage')).toBe(false);
	});
});
