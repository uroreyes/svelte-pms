import { fail } from '@sveltejs/kit';
import type { Actions } from './$types';
import { verifyEmail } from '$lib/server/auth/guest-account';
import { DomainError } from '$lib/server/cqrs/errors';
import { getDb } from '$lib/server/db';
import { logGuestFailure } from '$lib/server/auth/log-guest-failure';
import { rateLimit } from '$lib/server/security/rate-limit';

const failure = (status: number, message: string) => fail(status, { done: false, message });

export const actions: Actions = {
	default: async ({ request, getClientAddress }) => {
		if (!rateLimit(`guest-token:${getClientAddress()}`, 10, 5 * 60_000)) {
			return failure(429, 'Too many attempts. Try again in a few minutes.');
		}
		try {
			const form = await request.formData();
			// Cut to the schema limit, so an over-long token reads as an invalid link.
			await verifyEmail(getDb(), { token: String(form.get('token') ?? '').slice(0, 128) });
			return { done: true, message: 'Your email is confirmed.' };
		} catch (e) {
			if (e instanceof DomainError) return failure(422, e.message);
			logGuestFailure(e);
			return failure(500, 'Something went wrong. Try again.');
		}
	}
};
