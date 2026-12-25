import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { stepPath } from '$lib/features/booking-engine/wizard';
import { loginGuest, registerGuest, sendVerification } from '$lib/server/auth/guest-account';
import { GUEST_COOKIE, GUEST_SESSION_TTL_MS, revokeGuestSession } from '$lib/server/auth/guest-session';
import { guestMail } from '$lib/server/config';
import { DomainError, toApiError } from '$lib/server/cqrs/errors';
import { getDb } from '$lib/server/db';
import { logGuestFailure as logFailure } from '$lib/server/auth/log-guest-failure';
import { rateLimit } from '$lib/server/security/rate-limit';
import { cookiePath } from '$lib/shared/domain/base-path';
import { appBase, appPath } from '$lib/shared/paths';

type Action = 'signup' | 'login' | 'logout' | 'resend';

const FIELD_LABEL: Record<string, string> = { firstName: 'First name: ', lastName: 'Last name: ', email: 'Email: ', password: '' };

const failure = (action: Action, status: number, message: string, email = '') => fail(status, { action, done: false, message, email });
const tooMany = (action: Action) => failure(action, 429, 'Too many attempts. Try again in a few minutes.');
const field = (form: FormData, name: string) => String(form.get(name) ?? '');

function failed(action: Action, e: unknown, email = '') {
	if (e instanceof DomainError) {
		const { status, error } = toApiError(e, 'guest-account');
		return failure(action, status, error.message.replace(/^(\w+): /, (prefix, name: string) => FIELD_LABEL[name] ?? prefix), email);
	}
	logFailure(e);
	return failure(action, 500, 'Something went wrong. Try again.', email);
}

/** Shared by signup and login: `authenticate` returns the session token for the cookie. */
async function enter(
	{ request, cookies, url }: RequestEvent,
	slug: string,
	action: 'signup' | 'login',
	authenticate: (form: FormData) => Promise<string>
) {
	let email = '';
	let next = '';
	try {
		const form = await request.formData();
		email = field(form, 'email').slice(0, 254);
		next = field(form, 'next');
		cookies.set(GUEST_COOKIE, await authenticate(form), {
			path: cookiePath(appBase()),
			httpOnly: true,
			sameSite: 'lax',
			secure: url.protocol === 'https:',
			maxAge: Math.floor(GUEST_SESSION_TTL_MS / 1000)
		});
	} catch (e) {
		return failed(action, e, email);
	}
	redirect(303, appPath(next === 'checkout' ? stepPath(slug, 'checkout') : `/book/${slug}/account`));
}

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
