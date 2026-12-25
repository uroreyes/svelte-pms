import { redirect } from '@sveltejs/kit';
import { loadDone, stepPath } from '$lib/features/booking-engine/wizard';
import { appPath } from '$lib/shared/paths';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ params }) => {
	const done = loadDone(params.property);
	if (!done) redirect(307, appPath(stepPath(params.property, 'hotel')));
	return { slug: params.property, done };
};
