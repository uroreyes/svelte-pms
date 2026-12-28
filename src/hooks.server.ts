import { randomUUID } from 'node:crypto';
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit';
import { getDb } from '$lib/server/db';
import { GUEST_COOKIE, resolveGuestSession } from '$lib/server/auth/guest-session';
import { resolveSession, SESSION_COOKIE } from '$lib/server/auth/session';
import { alertSink } from '$lib/server/config';
import { reportError, setAlertSink } from '$lib/server/observability/report';

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

export const init: ServerInit = () => {
	setAlertSink(alertSink());
};

export const handle: Handle = async ({ event, resolve }) => {
	const forwarded = event.request.headers.get('x-request-id');
	event.locals.requestId = forwarded && REQUEST_ID.test(forwarded) ? forwarded : randomUUID();
	const token = event.cookies.get(SESSION_COOKIE);
	event.locals.actor = token ? await resolveSession(getDb(), token) : null;
	const guestToken = event.cookies.get(GUEST_COOKIE);
	event.locals.guestAccount = guestToken ? await resolveGuestSession(getDb(), guestToken) : null;

	const response = await resolve(event);
	response.headers.set('x-request-id', event.locals.requestId);
	response.headers.set('x-frame-options', 'DENY');
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
	response.headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
	return response;
};

/** The source is the route id, never the path: the iCal token is part of the path. */
export const handleError: HandleServerError = ({ error, event, status, message }) => {
	if (status >= 500) void reportError(error, { source: event.route.id ?? 'unknown', requestId: event.locals.requestId });
	return { message };
};
