import type { LayoutServerLoad } from './$types';
import { guestMail } from '$lib/server/config';
import { getDb } from '$lib/server/db';
import { loadPropertyBySlug } from '$lib/server/domain/property';

export const load: LayoutServerLoad = async ({ locals, params }) => {
	const account = locals.guestAccount;
	// An unknown hotel is reported by the page's own load; the footer only needs a name.
	const hotel = await loadPropertyBySlug(getDb(), params.property).catch(() => null);
	return {
		hotelName: hotel?.name ?? '',
		mailEnabled: guestMail() !== null,
		account:
			account?.propertySlug === params.property
				? { firstName: account.firstName, lastName: account.lastName, email: account.email, emailVerified: account.emailVerified }
				: null
	};
};
