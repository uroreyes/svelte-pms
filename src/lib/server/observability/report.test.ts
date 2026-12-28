import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mailer } from '../mail';
import { alertSinkFrom, mailAlertSink } from './alert-mail';
import { reportError, setAlertSink, type ErrorReport } from './report';

const SECRET = 'jane.doe@example.com';

/** Shape of a Drizzle query error: SQL and params in the message, the driver error as cause. */
function wrappedError(): Error {
	const cause = Object.assign(new Error('relation "guest" does not exist'), { code: '42P01' });
	return new Error(`Failed query: select * from guest where email = $1\nparams: ${SECRET}\n    at ${SECRET}`, { cause });
}

let clock = Date.parse('2030-01-01T00:00:00Z');
let lines: string[] = [];
let sent: ErrorReport[] = [];

beforeEach(() => {
	// The limiter is shared by the process: start each case past every window of the previous one.
	clock += 2 * 60 * 60_000;
	vi.useFakeTimers();
	vi.setSystemTime(clock);
	lines = [];
	sent = [];
	vi.spyOn(console, 'error').mockImplementation((line: unknown) => void lines.push(String(line)));
	setAlertSink(async (r) => void sent.push(r));
});

afterEach(() => {
	setAlertSink(null);
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('reportError', () => {
	it('logs one JSON line without SQL or params', async () => {
		await reportError(wrappedError(), { source: 'guests.list', requestId: 'req-12345678' });

		expect(lines).toHaveLength(1);
		const logged = JSON.parse(lines[0]!) as Record<string, string>;
		expect(logged).toMatchObject({
			level: 'error',
			requestId: 'req-12345678',
			source: 'guests.list',
			name: 'Error',
			code: '42P01',
			message: 'relation "guest" does not exist'
		});
		expect(logged.stack).toMatch(/^ {4}at /);
		expect(lines[0]).not.toContain(SECRET);
		expect(lines[0]).not.toContain('select');
	});

	it('does not log the SQL of a query error that has no cause', async () => {
		await reportError(new Error(`Failed query: select 1\nparams: ${SECRET}`), { source: 'a' });

		expect(lines[0]).not.toContain(SECRET);
		expect(lines[0]).not.toContain('select');
	});

	it('sends the sink identifiers only', async () => {
		await reportError(wrappedError(), { source: 'guests.list', requestId: 'req-12345678' });

		expect(sent).toEqual([
			{ source: 'guests.list', requestId: 'req-12345678', errorName: 'Error', code: '42P01', at: new Date(clock).toISOString() }
		]);
	});

	it('suppresses a duplicate for 15 minutes', async () => {
		await reportError(new Error('x'), { source: 'dup' });
		await reportError(new Error('y'), { source: 'dup' });
		expect(sent).toHaveLength(1);
		expect(lines).toHaveLength(2);

		vi.setSystemTime(clock + 15 * 60_000);
		await reportError(new Error('x'), { source: 'dup' });
		expect(sent).toHaveLength(2);
	});

	it('does not let repeats of one error use up the hourly budget', async () => {
		for (let i = 0; i < 20; i++) await reportError(new Error('x'), { source: 'noisy' });
		await reportError(new TypeError('x'), { source: 'other' });

		expect(sent.map((r) => r.source)).toEqual(['noisy', 'other']);
	});

	it('sends at most 10 alerts per hour', async () => {
		for (let i = 0; i < 12; i++) await reportError(new Error('x'), { source: `s${i}` });

		expect(sent).toHaveLength(10);
	});

	it.each([
		['rejecting', () => Promise.reject(new RangeError(SECRET))],
		[
			'throwing',
			(): Promise<void> => {
				throw new RangeError(SECRET);
			}
		]
	])('contains a %s sink and logs its error name only', async (kind, sink) => {
		setAlertSink(sink);

		await expect(reportError(new Error('x'), { source: kind })).resolves.toBeUndefined();

		expect(lines).toHaveLength(2);
		expect(lines[1]).toBe('[alert] sink failed: RangeError');
	});
});

describe('mailAlertSink', () => {
	it('mails source, request id, time, error name and code', async () => {
		const send = vi.fn<Mailer>(async () => {});

		await mailAlertSink({ send, appUrl: 'http://localhost' }, 'ops@pms.test')({
			source: 'night-audit',
			requestId: 'req-12345678',
			errorName: 'Error',
			code: null,
			at: '2030-01-01T00:00:00.000Z'
		});

		expect(send).toHaveBeenCalledWith({
			to: 'ops@pms.test',
			subject: '[PMS] Error in night-audit',
			text: 'Source: night-audit\nRequest id: req-12345678\nTime: 2030-01-01T00:00:00.000Z\nError: Error\nCode: -'
		});
	});
});

describe('alertSinkFrom', () => {
	it('is off without an address, and warns once when mail is off', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			expect(alertSinkFrom('  ', { send: vi.fn(), appUrl: 'http://localhost' })).toBeNull();
			expect(alertSinkFrom(undefined, null)).toBeNull();
			expect(warn).not.toHaveBeenCalled();
			expect(alertSinkFrom('ops@pms.test', null)).toBeNull();
			expect(alertSinkFrom('ops@pms.test', null)).toBeNull();
			expect(warn).toHaveBeenCalledTimes(1);
		} finally {
			warn.mockRestore();
		}
	});
});
