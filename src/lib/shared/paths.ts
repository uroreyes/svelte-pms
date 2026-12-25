/**
 * Runtime path seam for sub-path deployment. The only module allowed to import `$app/paths`.
 * Isomorphic. Evaluated per call, never cached at module level.
 */
import { resolve } from '$app/paths';
import { stripBase, withBase } from '$lib/shared/domain/base-path';

/** '' at root, e.g. '/svelte-pms' under a sub-path. */
export function appBase(): string {
	return resolve('/').slice(0, -1);
}

/** Prefix an app-relative path (href, action, goto, redirect, fetch, displayed URLs). */
export function appPath(path: string): string {
	return withBase(appBase(), path);
}

/** Remove the base from a pathname so it can be compared with route paths. */
export function routePath(pathname: string): string {
	return stripBase(appBase(), pathname);
}
