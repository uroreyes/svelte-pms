import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { pendingKey } from './pending-keys';

describe('pendingKey', () => {
	it('reuses the same key for the same command and input until settled', () => {
		const first = pendingKey('test.reuse', { a: 1 });
		const again = pendingKey('test.reuse', { a: 1 });
		expect(again.key).toBe(first.key);
		first.settle();
	});

	it('issues a new key after settle', () => {
		const first = pendingKey('test.settle', { a: 1 });
		first.settle();
		const next = pendingKey('test.settle', { a: 1 });
		expect(next.key).not.toBe(first.key);
		next.settle();
	});

	it('uses other keys for other input or another command', () => {
		const base = pendingKey('test.other', { a: 1 });
		const otherInput = pendingKey('test.other', { a: 2 });
		const otherCommand = pendingKey('test.other.2', { a: 1 });
		expect(otherInput.key).not.toBe(base.key);
		expect(otherCommand.key).not.toBe(base.key);
		[base, otherInput, otherCommand].forEach((p) => p.settle());
	});

	it('settling one input keeps the key of another pending input', () => {
		const a = pendingKey('test.keep', { a: 1 });
		const b = pendingKey('test.keep', { a: 2 });
		b.settle();
		expect(pendingKey('test.keep', { a: 1 }).key).toBe(a.key);
		a.settle();
	});

	it('an old settle does not drop a newer key', () => {
		const old = pendingKey('test.stale', { a: 1 });
		old.settle();
		const newer = pendingKey('test.stale', { a: 1 });
		old.settle();
		expect(pendingKey('test.stale', { a: 1 }).key).toBe(newer.key);
		newer.settle();
	});

	it('issues RFC 4122 v4 keys that pass z.uuid()', () => {
		const p = pendingKey('test.uuid', {});
		expect(z.uuid().safeParse(p.key).success).toBe(true);
		p.settle();
	});
});
