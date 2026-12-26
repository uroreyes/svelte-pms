import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { loginGuest, registerGuest, sendVerification } from '$lib/server/auth/guest-account';
import { enter, failed, failure, field, tooMany } from '$lib/server/auth/guest-form';
import { GUEST_COOKIE, revokeGuestSession } from '$lib/server/auth/guest-session';
import { guestMail } from '$lib/server/config';
import { getDb } from '$lib/server/db';
import { logGuestFailure as logFailure } from '$lib/server/auth/log-guest-failure';
import { rateLimit } from '$lib/server/security/rate-limit';
import { cookiePath } from '$lib/shared/domain/base-path';
import { appBase, appPath } from '$lib/shared/paths';

export const load: PageServerLoad = () => ({ mailEnabled: guestMail() !== null });

export const actions: Actions = {
	signup: async (event) => {
		if (!rateLimit(`guest-signup:${event.getClientAddress()}`, 5, 10 * 60_000)) return tooMany('signup');
		const property = event.params.property;
		return enter(event, property, 'signup', async (form) => {
			const mail = guestMail();
			const { token, accountId } = await registerGuest(getDb(), {
				property,
				firstName: field(form, 'firstName'),
				lastName: field(form, 'lastName'),
				email: field(form, 'email'),
				password: field(form, 'password')
			});
			// Not awaited: a slow or broken mail server must not block the sign-up.
			if (mail) void sendVerification(getDb(), accountId, mail).catch(logFailure);
			return token;
		});
	},
	login: async (event) => {
		if (!rateLimit(`guest-login:${event.getClientAddress()}`, 10, 5 * 60_000)) return tooMany('login');
		const property = event.params.property;
		return enter(event, property, 'login', async (form) => {
			const { token } = await loginGuest(getDb(), { property, email: field(form, 'email'), password: field(form, 'password') });
			return token;
		});
	},
	logout: async ({ cookies, params, url }) => {
		try {
			const token = cookies.get(GUEST_COOKIE);
			if (token) await revokeGuestSession(getDb(), token);
			// Same `secure` as when set, or a browser on plain http ignores the delete.
			cookies.delete(GUEST_COOKIE, { path: cookiePath(appBase()), secure: url.protocol === 'https:' });
		} catch (e) {
			return failed('logout', e);
		}
		redirect(303, appPath(`/book/${params.property}/account`));
	},
	resend: async ({ locals, params, getClientAddress }) => {
		if (!rateLimit(`guest-resend:${getClientAddress()}`, 5, 10 * 60_000)) return tooMany('resend');
		const account = locals.guestAccount;
		if (account?.propertySlug !== params.property) return failure('resend', 401, 'Your session has ended. Log in again.');
		try {
			const mail = guestMail();
			if (!mail) return failure('resend', 422, 'Email is not available right now.');
			void sendVerification(getDb(), account.accountId, mail).catch(logFailure);
			// Worded for the hourly mail cap, which drops the mail silently and keeps the earlier link valid.
			return { action: 'resend' as const, done: true, message: 'Check your inbox for the link. If no new email arrives, use the latest one or try again in an hour.', email: '' };
		} catch (e) {
			return failed('resend', e);
		}
	}
};
