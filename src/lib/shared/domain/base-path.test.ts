import { describe, expect, it } from 'vitest';
import { cookiePath, parseBasePath, stripBase, withBase } from './base-path.js';

describe('base-path', () => {
	it('parses empty input as root', () => {
		expect(parseBasePath(undefined)).toBe('');
		expect(parseBasePath('')).toBe('');
		expect(parseBasePath('  ')).toBe('');
	});

	it('accepts "/segment" and multi-segment bases, trimming surrounding whitespace', () => {
		expect(parseBasePath('/svelte-pms')).toBe('/svelte-pms');
		expect(parseBasePath(' /svelte-pms ')).toBe('/svelte-pms');
		expect(parseBasePath('/a/b')).toBe('/a/b');
	});

	it('rejects malformed bases with a BASE_PATH error', () => {
		const invalid = ['svelte-pms', '/svelte-pms/', '/', '//x', '/a//b', '/a b', '/..', '/a/../b', '/.hidden', 'https://x', '/a?b', '/a#b'];
		for (const raw of invalid) {
			expect(() => parseBasePath(raw), raw).toThrow('BASE_PATH must be');
		}
	});

	it('prefixes paths; root base leaves them unchanged', () => {
		expect(withBase('', '/')).toBe('/');
		expect(withBase('', '/reservations')).toBe('/reservations');
		expect(withBase('/svelte-pms', '/')).toBe('/svelte-pms/');
		expect(withBase('/svelte-pms', '/api/folio/ledger')).toBe('/svelte-pms/api/folio/ledger');
		expect(withBase('/svelte-pms', '/reservations?new=1')).toBe('/svelte-pms/reservations?new=1');
	});

	it('rejects paths that do not start with "/"', () => {
		expect(() => withBase('/svelte-pms', 'reservations')).toThrow('withBase: path must start with "/"');
		expect(() => withBase('', '?x=1')).toThrow('withBase: path must start with "/"');
	});

	it('strips the base only at a segment boundary', () => {
		expect(stripBase('', '/reservations')).toBe('/reservations');
		expect(stripBase('/svelte-pms', '/svelte-pms')).toBe('/');
		expect(stripBase('/svelte-pms', '/svelte-pms/')).toBe('/');
		expect(stripBase('/svelte-pms', '/svelte-pms/reports/audit')).toBe('/reports/audit');
		expect(stripBase('/svelte-pms', '/svelte-pmsx/y')).toBe('/svelte-pmsx/y');
		expect(stripBase('/svelte-pms', '/other')).toBe('/other');
	});

	it('uses the base as cookie path, or "/" at root', () => {
		expect(cookiePath('')).toBe('/');
		expect(cookiePath('/svelte-pms')).toBe('/svelte-pms');
	});
});
