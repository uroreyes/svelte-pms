/**
 * Pure URL-prefix rules for sub-path deployment (`BASE_PATH`, e.g. `/svelte-pms`).
 * Plain JS + JSDoc on purpose: `svelte.config.js` (plain Node) imports this file too.
 * No imports, no `process`, no `$app/*`.
 */

const BASE_PATTERN = /^(\/[A-Za-z0-9][A-Za-z0-9._-]*)+$/;

/**
 * Validates the build-time base path. Empty / whitespace-only means root.
 * @param {string | undefined} raw
 * @returns {'' | `/${string}`}
 */
export function parseBasePath(raw) {
	const trimmed = (raw ?? '').trim();
	if (trimmed === '') return '';
	if (!BASE_PATTERN.test(trimmed)) {
		throw new Error(`BASE_PATH must be empty or "/segment" without a trailing slash (e.g. /svelte-pms) — got "${raw}"`);
	}
	return /** @type {`/${string}`} */ (trimmed);
}

/**
 * Prefixes an app-relative path with the base. NOT idempotent: never pass an already-prefixed value.
 * @param {string} base
 * @param {string} path
 * @returns {string}
 */
export function withBase(base, path) {
	if (!path.startsWith('/')) {
		throw new Error(`withBase: path must start with "/" — got "${path}"`);
	}
	return base + path;
}

/**
 * Removes the base from a pathname so it can be compared with route paths.
 * @param {string} base
 * @param {string} pathname
 * @returns {string}
 */
export function stripBase(base, pathname) {
	if (base === '') return pathname;
	if (pathname === base || pathname.startsWith(base + '/')) {
		return pathname.slice(base.length) || '/';
	}
	return pathname;
}

/**
 * Session cookie `Path`: the base itself, or `/` at root.
 * @param {string} base
 * @returns {string}
 */
export function cookiePath(base) {
	return base || '/';
}
