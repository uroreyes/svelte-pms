import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, params }) => {
	const account = locals.guestAccount;
	return {
		account:
			account?.propertySlug === params.property
				? { firstName: account.firstName, lastName: account.lastName, email: account.email, emailVerified: account.emailVerified }
				: null
	};
};
