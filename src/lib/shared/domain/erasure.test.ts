import { describe, expect, it } from 'vitest';
import { ANONYMISED, isAnonymised, retentionCutoff } from './erasure';

describe('isAnonymised', () => {
	it('matches only the full placeholder name', () => {
		expect(isAnonymised(ANONYMISED)).toBe(true);
		expect(isAnonymised({ firstName: 'Anonymised', lastName: 'Santos' })).toBe(false);
		expect(isAnonymised({ firstName: 'Maria', lastName: 'Guest' })).toBe(false);
	});
});

describe('retentionCutoff', () => {
	it('goes back calendar months, clamping the day to the month end', () => {
		for (const [today, months, cutoff] of [
			['2030-03-31', 1, '2030-02-28'],
			['2028-03-31', 1, '2028-02-29'],
			['2030-03-01', 24, '2028-03-01'],
			['2030-01-15', 1, '2029-12-15'],
			['2028-02-29', 12, '2027-02-28'],
			['2030-05-31', 1, '2030-04-30']
		] as const) {
			expect(retentionCutoff(today, months), `${today} - ${months}`).toBe(cutoff);
		}
	});
});
