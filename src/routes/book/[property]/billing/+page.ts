import { redirect } from '@sveltejs/kit';
import { loadDraft, missingStep, stepPath } from '$lib/features/booking-engine/wizard';
import { appPath } from '$lib/shared/paths';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ params }) => {
	const missing = missingStep(loadDraft(params.property), 'billing');
	if (missing) redirect(307, appPath(stepPath(params.property, missing)));
	return { slug: params.property };
};
