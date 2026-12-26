import { redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { changePassword, sendVerification, updateProfile } from '$lib/server/auth/guest-account';
import { failed, failure, field, tooMany } from '$lib/server/auth/guest-form';
import { GUEST_COOKIE } from '$lib/server/auth/guest-session';
import { logGuestFailure } from '$lib/server/auth/log-guest-failure';
import { guestMail } from '$lib/server/config';
import { getDb } from '$lib/server/db';
import { rateLimit } from '$lib/server/security/rate-limit';
import { appPath } from '$lib/shared/paths';

const signedIn = ({ locals, params }: RequestEvent) =>
	locals.guestAccount?.propertySlug === params.property ? locals.guestAccount : null;

export const load: PageServerLoad = (event) => {
	if (!signedIn(event)) redirect(303, appPath(`/book/${event.params.property}/account`));
};

async function save(event: RequestEvent, action: 'profile' | 'password', run: (accountId: string, form: FormData) => Promise<string>) {
	const account = signedIn(event);
	if (!account) return failure(action, 401, 'Your session has ended. Log in again.');
	// Both forms check the current password, so both are limited per account.
	if (!rateLimit(`guest-${action}:${account.accountId}`, 10, 5 * 60_000)) return tooMany(action);
	try {
		const message = await run(account.accountId, await event.request.formData());
		return { action, done: true, message, email: '' };
	} catch (e) {
		return failed(action, e);
	}
}

export const actions: Actions = {
	profile: (event) =>
		save(event, 'profile', async (accountId, form) => {
			const { emailChanged } = await updateProfile(getDb(), accountId, {
				firstName: field(form, 'firstName'),
				lastName: field(form, 'lastName'),
				email: field(form, 'email'),
				currentPassword: field(form, 'currentPassword')
			});
			const mail = emailChanged ? guestMail() : null;
			if (!mail) return 'Profile saved.';
			void sendVerification(getDb(), accountId, mail).catch(logGuestFailure);
			return 'Profile saved. Check your inbox to confirm the new email.';
		}),
	password: (event) =>
		save(event, 'password', async (accountId, form) => {
			await changePassword(getDb(), accountId, event.cookies.get(GUEST_COOKIE) ?? '', {
				currentPassword: field(form, 'currentPassword'),
				newPassword: field(form, 'newPassword')
			});
			return 'Password changed. Other devices have been logged out.';
		})
};
