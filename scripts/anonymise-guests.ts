/**
 * Guest data retention: anonymises guests and deletes dormant online accounts older than --months.
 * Dry run by default; --apply writes and cannot be undone.
 *   DATABASE_URL=… npm run pii:retention -- --months <1-600> [--property <slug>] [--apply]
 * Exit codes: 0 ok · 1 fatal or bad arguments. Output holds property slugs and counts only.
 */
import { createDb } from '$lib/server/db/client';
import { errorSummary } from '$lib/server/maintenance/error-summary';
import { runGuestRetention } from '$lib/server/maintenance/guest-retention';
import { parseRetentionArgs } from '$lib/server/maintenance/retention-args';

const USAGE = 'Usage: anonymise-guests --months <1-600> [--property <slug>] [--apply]';

async function main(): Promise<number> {
	const parsed = parseRetentionArgs(process.argv.slice(2));
	if (!parsed.ok) {
		console.error(parsed.error);
		console.error(USAGE);
		return 1;
	}
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error('DATABASE_URL is not set');
		return 1;
	}
	const { months, propertySlug, apply } = parsed.args;
	const { db, close } = createDb(url, { max: 2 });
	try {
		const results = await runGuestRetention(db, { months, propertySlug: propertySlug ?? undefined, apply, now: new Date() });
		for (const r of results) {
			console.log(
				`[${r.slug}] cutoff ${r.cutoff}: ${apply ? 'anonymised' : 'would anonymise'} ${r.guests} guest(s), ` +
					`${apply ? 'deleted' : 'would delete'} ${r.accounts} account(s), ${r.blocked} guest(s) blocked`
			);
		}
		if (!apply) console.log('Dry run: nothing was written. Add --apply to erase.');
		return 0;
	} finally {
		await close();
	}
}

main()
	.then((code) => {
		process.exitCode = code;
	})
	.catch((e: unknown) => {
		console.error(errorSummary(e));
		process.exitCode = 1;
	});
