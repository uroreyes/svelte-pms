import { describe, expect, it } from 'vitest';
import { parseRetentionArgs } from './retention-args';

describe('parseRetentionArgs', () => {
	it('is a dry run over every property unless told otherwise', () => {
		expect(parseRetentionArgs(['--months', '24'])).toEqual({
			ok: true,
			args: { months: 24, propertySlug: null, apply: false }
		});
	});

	it('parses every flag in any order', () => {
		expect(parseRetentionArgs(['--apply', '--property', 'harbor-house', '--months', '600'])).toEqual({
			ok: true,
			args: { months: 600, propertySlug: 'harbor-house', apply: true }
		});
	});

	it('requires --months', () => {
		for (const argv of [[], ['--apply'], ['--property', 'harbor-house']]) {
			expect(parseRetentionArgs(argv), argv.join(' ')).toEqual({ ok: false, error: 'Missing --months <n>' });
		}
	});

	it('rejects months outside 1-600 or not a whole number', () => {
		for (const value of ['0', '601', '-1', '1.5', '1e2', '0x18', 'abc', ' 24']) {
			expect(parseRetentionArgs(['--months', value, '--apply']), value).toEqual({
				ok: false,
				error: '--months must be a whole number from 1 to 600'
			});
		}
	});

	it('rejects a flag without its value', () => {
		expect(parseRetentionArgs(['--months'])).toEqual({ ok: false, error: '--months requires a value' });
		expect(parseRetentionArgs(['--months', '24', '--property', '--apply'])).toEqual({
			ok: false,
			error: '--property requires a value'
		});
		expect(parseRetentionArgs(['--months', '24', '--property', '  '])).toEqual({
			ok: false,
			error: '--property requires a value'
		});
	});

	it('rejects unknown, equals-form and duplicate arguments', () => {
		expect(parseRetentionArgs(['--months', '24', '--aply'])).toEqual({ ok: false, error: 'Unknown argument: --aply' });
		expect(parseRetentionArgs(['--months=24'])).toEqual({ ok: false, error: 'Unknown argument: --months=24' });
		expect(parseRetentionArgs(['--months', '24', '--apply', 'false'])).toEqual({ ok: false, error: 'Unknown argument: false' });
		expect(parseRetentionArgs(['--months', '24', '--months', '1'])).toEqual({ ok: false, error: 'Duplicate argument: --months' });
	});
});
