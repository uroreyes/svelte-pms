import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import { setAlertSink, type AlertSink } from '../observability/report';
import { publicFile, readJsonBody, runAfterCommit, staffQuery } from './endpoint';
import { conflict, notFound } from './errors';

// The adapter tests run without a database; only authorization would read it.
vi.mock('../domain/permissions', () => ({ loadPermissions: async () => new Set() }));
// getDb() only builds a lazy client from this URL; nothing connects.
vi.mock('$env/dynamic/private', () => ({ env: { DATABASE_URL: 'postgres://unused:unused@localhost:5432/unused' } }));

const post = (body: string, contentType = 'application/json') =>
	new Request('http://test/api', { method: 'POST', headers: { 'content-type': contentType }, body });

describe('readJsonBody', () => {
	const big = JSON.stringify({ data: 'a'.repeat(300 * 1024) });

	it('rejects a 300 KiB body by default', async () => {
		await expect(readJsonBody(post(big))).rejects.toThrow('Request body too large');
	});

	it('accepts it when the route raises the limit', async () => {
		await expect(readJsonBody(post(big), 500 * 1024)).resolves.toEqual(JSON.parse(big));
	});

	it('still rejects a non-JSON content type with a raised limit', async () => {
		await expect(readJsonBody(post('{}', 'text/plain'), 500 * 1024)).rejects.toThrow('Expected application/json body');
	});
});

describe('publicFile', () => {
	const File = query<{ contentType: string; bytes: Uint8Array }>()({
		name: 'test.file',
		path: '/api/public/file',
		input: z.object({ id: z.string() }),
		permission: 'public'
	});
	const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x80]);
	const route = publicFile(
		File,
		async ({ id }) => {
			if (id !== 'known') throw notFound('Photo');
			return { contentType: 'image/jpeg', bytes };
		},
		{ rate: { limit: 10, windowMs: 60_000 } }
	);
	const get = async (id: string) =>
		route({ url: new URL(`http://test/api/public/file?id=${id}`), getClientAddress: () => '127.0.0.1' } as unknown as RequestEvent);

	it('serves the exact bytes with locked-down headers', async () => {
		const res = await get('known');
		expect(res.status).toBe(200);
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
		expect(res.headers.get('content-type')).toBe('image/jpeg');
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
		expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
	});

	it('answers a domain error as uncached JSON', async () => {
		const res = await get('other');
		expect(res.status).toBe(404);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.json()).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: 'Photo not found' } });
	});
});

describe('runAfterCommit', () => {
	const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
	const spyLog = () => vi.spyOn(console, 'error').mockImplementation(() => {});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('hands a fresh result to `after` without running it inline', async () => {
		const after = vi.fn();
		runAfterCommit('test.cmd', { id: 'a' }, after);
		expect(after).not.toHaveBeenCalled();
		await settle();
		expect(after).toHaveBeenCalledExactlyOnceWith({ id: 'a' });
	});

	it('skips a replayed result', async () => {
		const after = vi.fn();
		runAfterCommit('test.cmd', { id: 'a', replayed: true }, after);
		await settle();
		expect(after).not.toHaveBeenCalled();
	});

	it('contains a synchronous throw and logs the error name, not the message', async () => {
		const log = spyLog();
		expect(() =>
			runAfterCommit('test.cmd', {}, () => {
				throw new TypeError('could not reach guest@example.com');
			})
		).not.toThrow();
		await settle();
		expect(log.mock.calls).toEqual([['[after-commit] test.cmd failed', 'TypeError']]);
	});

	it('contains a rejection and logs only its code', async () => {
		const log = spyLog();
		const error = Object.assign(new Error('550 guest@example.com rejected'), { code: 'EENVELOPE' });
		runAfterCommit('test.cmd', {}, () => Promise.reject(error));
		await settle();
		expect(log.mock.calls).toEqual([['[after-commit] test.cmd failed', 'EENVELOPE']]);
	});

	it('logs "unknown" for a non-Error rejection', async () => {
		const log = spyLog();
		runAfterCommit('test.cmd', {}, () => Promise.reject('guest@example.com'));
		await settle();
		expect(log.mock.calls).toEqual([['[after-commit] test.cmd failed', 'unknown']]);
	});

	it('returns at once when `after` never resolves', async () => {
		const after = vi.fn(() => new Promise<void>(() => {}));
		expect(runAfterCommit('test.cmd', {}, after)).toBeUndefined();
		await settle();
		expect(after).toHaveBeenCalledOnce();
	});
});

describe('unhandled errors', () => {
	const contract = (name: string) =>
		query<null>()({ name, path: '/api/test', input: z.object({}), permission: 'authenticated' });
	const call = async (name: string, error: Error) => {
		const failing = contract(name);
		const route = staffQuery(failing, async () => {
			throw error;
		});
		return route({
			url: new URL('http://test/api/test'),
			locals: { actor: { propertyId: 'p', role: 'ADMIN' }, requestId: 'req-12345678' }
		} as unknown as RequestEvent);
	};
	const sink = vi.fn<AlertSink>(async () => {});

	beforeEach(() => {
		sink.mockClear();
		setAlertSink(sink);
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => {
		setAlertSink(null);
		vi.restoreAllMocks();
	});
	it('answers 500 and alerts with the contract name and request id', async () => {
		const res = await call('test.boom', new Error('boom'));

		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'Unexpected server error' } });
		expect(sink).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ source: 'test.boom', requestId: 'req-12345678' }));
	});

	it('does not alert on a domain error', async () => {
		const res = await call('test.refused', conflict('No'));

		expect(res.status).toBe(409);
		expect(sink).not.toHaveBeenCalled();
	});
});
