import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PATHS_MODULE = 'lib/shared/paths.ts';

// Guard is literal-only: it flags root-absolute string literals. Variable arguments
// (e.g. goto(url)) are not checked.
const URL_PATTERNS: Record<string, RegExp> = {
	'root-absolute attribute': /\b(?:href|action|formaction|src)=(?:"|'|\{`|\{"|\{')\/(?!\/)/,
	'root-absolute goto': /\bgoto\(\s*[`'"]\//,
	'root-absolute redirect': /\bredirect\(\s*\d{3}\s*,\s*[`'"]\//,
	'root-absolute fetch': /\bfetch\(\s*[`'"]\//,
	'origin + un-prefixed path': /\.origin\}\//,
	'root-absolute ternary attribute': /\b(?:href|action|formaction|src)=\{[^}]*[?:]\s*[`'"]\/(?!\/)/,
	'root-absolute location': /\blocation(?:\.href\s*=|\.assign\()\s*[`'"]\/(?!\/)/,
	'root-absolute new URL': /\bnew URL\(\s*[`'"]\/(?!\/)/
};
const pat = (name: string): RegExp => URL_PATTERNS[name]!;
const APP_PATHS_IMPORT = /from\s+['"]\$app\/paths['"]/;

function walk(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = join(dir, e.name);
		return e.isDirectory() ? walk(p) : [p];
	});
}

const files = walk(SRC)
	.filter((p) => /\.(svelte|ts)$/.test(p) && !p.endsWith('.test.ts'))
	.map((p) => ({ rel: relative(SRC, p).split(sep).join('/'), text: readFileSync(p, 'utf8') }));

function scan(
	patterns: Record<string, RegExp>,
	skipPathsModule: boolean,
	source = files
): string[] {
	return source.flatMap(({ rel, text }) =>
		skipPathsModule && rel === PATHS_MODULE
			? []
			: text.split('\n').flatMap((line, i) =>
					Object.entries(patterns)
						.filter(([, re]) => re.test(line))
						.map(([name]) => `${rel}:${i + 1}: [${name}] ${line.trim()}`)
				)
	);
}

describe('sub-path guard', () => {
	it('scans a non-trivial set of files', () => {
		expect(files.length).toBeGreaterThan(50);
		expect(files.some((f) => f.rel === PATHS_MODULE)).toBe(true);
	});

	it('no root-absolute URLs in src', () => {
		expect(scan(URL_PATTERNS, true)).toEqual([]);
	});

	it('only shared/paths.ts imports $app/paths', () => {
		expect(scan({ import: APP_PATHS_IMPORT }, true)).toEqual([]);
		const all = scan({ import: APP_PATHS_IMPORT }, false);
		expect(all).toHaveLength(1);
		expect(all[0]).toContain(PATHS_MODULE);
	});

	it('reports offenders planted in an in-test fixture', () => {
		const fixture = [
			{ rel: 'routes/x/+page.svelte', text: 'ok\n<a href="/reservations">x</a>' },
			{ rel: 'routes/y/+page.server.ts', text: "redirect(303, '/login');" }
		];
		expect(scan(URL_PATTERNS, true, fixture)).toEqual([
			'routes/x/+page.svelte:2: [root-absolute attribute] <a href="/reservations">x</a>',
			"routes/y/+page.server.ts:1: [root-absolute redirect] redirect(303, '/login');"
		]);
	});

	it('patterns catch known offenders', () => {
		const hits: [RegExp, string][] = [
			[pat('root-absolute attribute'), '<a href="/reservations">'],
			[pat('root-absolute goto'), "goto('/x')"],
			[pat('root-absolute redirect'), "redirect(303, '/login')"],
			[pat('root-absolute fetch'), "fetch('/api/x')"],
			[pat('origin + un-prefixed path'), '{page.url.origin}/api/x'],
			[pat('root-absolute ternary attribute'), "<a href={ok ? '/a' : appPath('/b')}>"],
			[pat('root-absolute ternary attribute'), "<a href={ok ? appPath('/a') : '/b'}>"],
			[pat('root-absolute location'), "location.href = '/x'"],
			[pat('root-absolute location'), "location.assign('/x')"],
			[pat('root-absolute new URL'), "new URL('/x', origin)"],
			[APP_PATHS_IMPORT, "import { base } from '$app/paths'"]
		];
		for (const [re, line] of hits) expect(re.test(line), line).toBe(true);
	});

	it('patterns allow relative and wrapped forms', () => {
		const allowed = [
			'<a href="?new=1">',
			"<a href={appPath('/x')}>",
			'goto(`?${qs}`)',
			"{ href: '/setup', label: 'Property' }",
			"path: '/api/staff'",
			"goto(appPath('/x'))",
			"fetch(appPath('/api/x'))",
			"redirect(303, appPath('/login'))",
			"<a href={ok ? '?a=1' : appPath('/b')}>",
			"<a href={ok ? appPath('/a') : appPath('/b')}>",
			"location.assign(appPath('/x'))",
			"new URL(appPath('/x'), origin)"
		];
		for (const line of allowed)
			for (const [name, re] of Object.entries(URL_PATTERNS))
				expect(re.test(line), `${name}: ${line}`).toBe(false);
	});
});
