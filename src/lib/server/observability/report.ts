/**
 * Unhandled server errors: one structured log line, plus a capped alert through an injected sink.
 * No SQL, bound params or input leave here; the alert carries no message or stack either. No env, db or mail access.
 */
import { randomUUID } from 'node:crypto';
import { pgErrorCode } from '../db/pg-errors';
import { errorSummary } from '../maintenance/error-summary';
import { rateLimit } from '../security/rate-limit';

export interface ErrorReport {
	requestId: string;
	source: string;
	errorName: string;
	code: string | null;
	at: string;
}

export type AlertSink = (r: ErrorReport) => Promise<void>;

const REPEAT_WINDOW_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;
const ALERTS_PER_HOUR = 10;

let alertSink: AlertSink | null = null;

export function setAlertSink(sink: AlertSink | null): void {
	alertSink = sink;
}

const nameOf = (e: unknown): string => (e instanceof Error ? e.name : typeof e);

function codeOf(e: unknown): string | null {
	const own = e && typeof e === 'object' ? (e as { code?: unknown }).code : undefined;
	return pgErrorCode(e) ?? (typeof own === 'string' ? own : null);
}

/** A query error without a driver cause has the SQL itself as its message. */
function messageOf(e: unknown): string {
	const summary = errorSummary(e);
	return summary.startsWith('Failed query') ? 'Failed query' : summary;
}

/** Frame lines only. The message heads the stack and may span lines of bound params, so it is cut off first. */
function framesOf(e: unknown): string {
	if (!(e instanceof Error) || !e.stack) return '';
	const start = e.message ? e.stack.indexOf(e.message) : -1;
	const tail = start < 0 ? e.stack : e.stack.slice(start + e.message.length);
	return tail
		.split('\n')
		.filter((line) => line.startsWith('    at '))
		.join('\n');
}

/** The per-error key is checked first so repeats of one error do not use up the hourly budget. */
const underAlertCaps = (r: ErrorReport): boolean =>
	rateLimit(`alert:${r.source}:${r.errorName}:${r.code}`, 1, REPEAT_WINDOW_MS) && rateLimit('alert-total', ALERTS_PER_HOUR, HOUR_MS);

/** Never throws or rejects. */
export async function reportError(e: unknown, ctx: { source: string; requestId?: string }): Promise<void> {
	try {
		const report: ErrorReport = {
			requestId: ctx.requestId ?? randomUUID(),
			source: ctx.source,
			errorName: nameOf(e),
			code: codeOf(e),
			at: new Date().toISOString()
		};
		console.error(
			JSON.stringify({
				level: 'error',
				time: report.at,
				requestId: report.requestId,
				source: report.source,
				name: report.errorName,
				code: report.code,
				message: messageOf(e),
				stack: framesOf(e)
			})
		);
		if (!alertSink || !underAlertCaps(report)) return;
		try {
			await alertSink(report);
		} catch (failure) {
			console.error(`[alert] sink failed: ${nameOf(failure)}`);
		}
	} catch {
		// Reporting must never add a second failure to the one being reported.
	}
}
