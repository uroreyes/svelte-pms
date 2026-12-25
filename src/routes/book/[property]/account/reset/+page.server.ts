import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requestPasswordReset, resetPassword } from '$lib/server/auth/guest-account';
import { guestMail } from '$lib/server/config';
import { DomainError } from '$lib/server/cqrs/errors';
import { getDb } from '$lib/server/db';
import { logGuestFailure as logFailure } from '$lib/server/auth/log-guest-failure';
import { rateLimit } from '$lib/server/security/rate-limit';

const failure = (status: number, message: string) => fail(status, { done: false, message });
const tooMany = () => failure(429, 'Too many attempts. Try again in a few minutes.');

export const load: PageServerLoad = () => ({ mailEnabled: guestMail() !== null });

export const actions: Actions = {
	request: async ({ request, params, getClientAddress }) => {
		if (!rateLimit(`guest-forgot:${getClientAddress()}`, 5, 10 * 60_000)) return tooMany();
		try {
			const mail = guestMail();
			if (!mail) return failure(422, 'Password reset is not available online. Please contact the hotel.');
			const form = await request.formData();
			// Not awaited: the answer and its timing must not reveal whether the account exists.
			void requestPasswordReset(getDb(), { property: params.property, email: String(form.get('email') ?? '') }, mail).catch(logFailure);
			return { done: true, message: 'If an account exists for that email, we sent a link.' };
		} catch (e) {
			logFailure(e);
			return failure(500, 'Something went wrong. Try again.');
		}
	},
	confirm: async ({ request, getClientAddress }) => {
		if (!rateLimit(`guest-token:${getClientAddress()}`, 10, 5 * 60_000)) return tooMany();
		try {
			const form = await request.formData();
			// Cut to the schema limit, so an over-long token reads as an invalid link.
			await resetPassword(getDb(), { token: String(form.get('token') ?? '').slice(0, 128), password: String(form.get('password') ?? '') });
			return { done: true, message: 'Your password is changed. Log in with your new password.' };
		} catch (e) {
			if (e instanceof DomainError) return failure(422, e.message.replace(/^password: /, ''));
			logFailure(e);
			return failure(500, 'Something went wrong. Try again.');
		}
	}
};
