/** Fixed-window in-memory limiter (per process). Swap for Redis when scaling out. */
const windows = new Map<string, { count: number; resetAt: number }>();
let lastSweep = 0;

function sweep(now: number): void {
	if (now - lastSweep <= 60_000) return;
	for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
	lastSweep = now;
}

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
	sweep(now);
	const w = windows.get(key);
	if (!w || w.resetAt <= now) {
		windows.set(key, { count: 1, resetAt: now + windowMs });
		return true;
	}
	w.count += 1;
	return w.count <= limit;
}

export const LOCKOUT_ATTEMPTS = 10;
export const LOCKOUT_MS = 15 * 60_000;
export const LOCKOUT_MESSAGE = 'Too many failed attempts. Try again in 15 minutes.';

/**
 * Call BEFORE checking the password, so parallel guesses cannot overshoot. The last allowed attempt
 * restarts the clock (that starts the lock); refused attempts never extend it.
 */
export function takeLoginAttempt(key: string, now = Date.now()): boolean {
	sweep(now);
	const w = windows.get(key);
	if (!w || w.resetAt <= now) {
		windows.set(key, { count: 1, resetAt: now + LOCKOUT_MS });
		return true;
	}
	if (w.count >= LOCKOUT_ATTEMPTS) return false;
	w.count += 1;
	if (w.count === LOCKOUT_ATTEMPTS) w.resetAt = now + LOCKOUT_MS;
	return true;
}

export function clearLoginAttempts(key: string): void {
	windows.delete(key);
}
