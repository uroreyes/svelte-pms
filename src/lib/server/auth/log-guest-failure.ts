import { pgErrorCode } from '../db/pg-errors';

/** Code or name only: messages may hold form data or the link. */
export function logGuestFailure(e: unknown): void {
	const code = e instanceof Error && 'code' in e ? e.code : undefined;
	console.error('[guest-account] failed', pgErrorCode(e) ?? code ?? (e instanceof Error ? e.name : 'unknown'));
}
