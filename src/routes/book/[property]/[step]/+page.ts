import { error, redirect } from '@sveltejs/kit';
import { stepPath } from '$lib/features/booking-engine/wizard';
import { appPath } from '$lib/shared/paths';
import type { PageLoad } from './$types';

/** Old booking step URLs. */
export const load: PageLoad = ({ params }) => {
	if (params.step === 'rooms') redirect(307, appPath(stepPath(params.property, 'hotel')));
	if (['review', 'billing', 'payment'].includes(params.step)) redirect(307, appPath(stepPath(params.property, 'checkout')));
	error(404, 'Not found');
};
