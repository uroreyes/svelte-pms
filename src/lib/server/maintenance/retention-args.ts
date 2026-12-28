export interface RetentionArgs {
	months: number;
	propertySlug: string | null;
	apply: boolean;
}

export type ParseResult = { ok: true; args: RetentionArgs } | { ok: false; error: string };

export const MAX_MONTHS = 600;

const FLAGS = ['--months', '--property', '--apply'] as const;
type Flag = (typeof FLAGS)[number];

const isFlag = (token: string): token is Flag => (FLAGS as readonly string[]).includes(token);

class ArgError extends Error {}

const valueAfter = (argv: readonly string[], index: number, flag: Flag): string => {
	const next = argv[index + 1];
	if (next === undefined || next.startsWith('--') || next.trim() === '') throw new ArgError(`${flag} requires a value`);
	return next;
};

const toMonths = (value: string): number => {
	const months = /^\d+$/.test(value) ? Number(value) : Number.NaN;
	if (!(months >= 1 && months <= MAX_MONTHS)) throw new ArgError(`--months must be a whole number from 1 to ${MAX_MONTHS}`);
	return months;
};

/** Pure parser for the `anonymise-guests` CLI. Space-separated form only; without `--apply` it is a dry run. */
export function parseRetentionArgs(argv: readonly string[]): ParseResult {
	try {
		const seen = new Set<Flag>();
		let months: number | null = null;
		let propertySlug: string | null = null;
		let index = 0;
		while (index < argv.length) {
			const token = argv[index] as string;
			if (!isFlag(token)) throw new ArgError(`Unknown argument: ${token}`);
			if (seen.has(token)) throw new ArgError(`Duplicate argument: ${token}`);
			seen.add(token);
			if (token === '--apply') {
				index += 1;
				continue;
			}
			const value = valueAfter(argv, index, token);
			if (token === '--months') months = toMonths(value);
			else propertySlug = value;
			index += 2;
		}
		if (months === null) throw new ArgError('Missing --months <n>');
		return { ok: true, args: { months, propertySlug, apply: seen.has('--apply') } };
	} catch (err) {
		if (err instanceof ArgError) return { ok: false, error: err.message };
		throw err;
	}
}
