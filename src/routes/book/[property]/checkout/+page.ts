import { redirect } from '@sveltejs/kit';
import { askOrThrow } from '$lib/shared/cqrs/client';
import { GetHotel } from '$lib/features/booking-engine/get-hotel/contract';
import { loadDraft, missingStep, stepPath } from '$lib/features/booking-engine/wizard';
import { appPath } from '$lib/shared/paths';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params, fetch, parent }) => {
	const missing = missingStep(loadDraft(params.property), 'checkout');
	if (missing) redirect(307, appPath(stepPath(params.property, missing)));
	if (!(await parent()).account) redirect(307, appPath(`/book/${params.property}/account?next=checkout`));
	return { slug: params.property, hotel: await askOrThrow(GetHotel, { property: params.property }, fetch) };
};
