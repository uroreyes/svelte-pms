/** PR-25 wiring: init() installs the alert sink, handleError sends 5xx through it. Only env and SMTP are faked. */
import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { handleError, init } from './hooks.server';
import { setAlertSink } from '$lib/server/observability/report';

const send = vi.hoisted(() => vi.fn(async (_m: { to: string; subject: string; text: string }) => {}));

vi.mock('$env/dynamic/private', () => ({
	env: {
		ALERT_EMAIL: 'ops@pms.test',
		SMTP_URL: 'smtp://mail.test:1025',
		MAIL_FROM: 'no-reply@pms.test',
		APP_URL: 'http://localhost:8088'
	}
}));
vi.mock('$lib/server/mail', async (original) => ({
	...(await original<typeof import('$lib/server/mail')>()),
	smtpMailer: () => send
}));

const fail = (status: number, routeId: string, requestId: string) =>
	handleError({
		error: new Error(`failure ${status}`),
		event: { route: { id: routeId }, locals: { requestId } } as unknown as RequestEvent,
		status,
		message: 'Internal Error'
	});

describe('handleError alerting', () => {
	beforeAll(async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await init();
	});
	afterAll(() => {
		setAlertSink(null);
		vi.restoreAllMocks();
	});

	it('mails ALERT_EMAIL once for a 500, with the route id and request id, and not for a 404', async () => {
		await fail(404, '/missing', 'req-notfound-1');
		await fail(500, '/rooms/[id]', 'req-failed-500');
		await vi.waitFor(() => expect(send).toHaveBeenCalled());

		expect(send).toHaveBeenCalledTimes(1);
		const mail = send.mock.calls[0]![0];
		expect(mail.to).toBe('ops@pms.test');
		expect(mail.text).toContain('Source: /rooms/[id]');
		expect(mail.text).toContain('Request id: req-failed-500');
	});
});
