/** Shared by the guest login and register form actions: error replies and the session cookie. */
import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { stepPath } from '$lib/features/booking-engine/wizard';
import { GUEST_COOKIE, GUEST_SESSION_TTL_MS } from './guest-session';
import { logGuestFailure as logFailure } from './log-guest-failure';
import { DomainError, toApiError } from '$lib/server/cqrs/errors';
import { cookiePath } from '$lib/shared/domain/base-path';
import { appBase, appPath } from '$lib/shared/paths';

type Action = 'signup' | 'login' | 'logout' | 'resend' | 'profile' | 'password';

const FIELD_LABEL: Record<string, string> = { firstName: 'First name: ', lastName: 'Last name: ', email: 'Email: ', password: '', currentPassword: '', newPassword: '' };

export const failure = (action: Action, status: number, message: string, email = '') => fail(status, { action, done: false, message, email });
export const tooMany = (action: Action) => failure(action, 429, 'Too many attempts. Try again in a few minutes.');
export const field = (form: FormData, name: string) => String(form.get(name) ?? '');

export function failed(action: Action, e: unknown, email = '') {
	if (e instanceof DomainError) {
		const { status, error } = toApiError(e, 'guest-account');
		return failure(action, status, error.message.replace(/^(\w+): /, (prefix, name: string) => FIELD_LABEL[name] ?? prefix), email);
	}
	logFailure(e);
	return failure(action, 500, 'Something went wrong. Try again.', email);
}

/** Shared by signup and login: `authenticate` returns the session token for the cookie. */
export async function enter(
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
	// Fixed targets only: `next` comes from the form.
	redirect(303, appPath(next === 'checkout' ? stepPath(slug, 'checkout') : `/book/${slug}/account`));
}
