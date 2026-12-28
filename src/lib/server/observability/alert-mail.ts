/** Error alert by e-mail: identifiers only, never the error message, input or stack. */
import type { GuestMail } from '../mail';
import type { AlertSink } from './report';

let warnedOff = false;

/** The ALERT_EMAIL rule: null when the address is empty or mail is off. Warns once (variable names only). */
export function alertSinkFrom(to: string | undefined, mail: GuestMail | null): AlertSink | null {
	const address = to?.trim();
	if (!address) return null;
	if (mail) return mailAlertSink(mail, address);
	if (!warnedOff) {
		warnedOff = true;
		console.warn('[alert] disabled: ALERT_EMAIL is set but mail is off (needs SMTP_URL, MAIL_FROM, APP_URL)');
	}
	return null;
}

export function mailAlertSink(mail: GuestMail, to: string): AlertSink {
	return async (r) => {
		await mail.send({
			to,
			subject: `[PMS] Error in ${r.source}`,
			text: [
				`Source: ${r.source}`,
				`Request id: ${r.requestId}`,
				`Time: ${r.at}`,
				`Error: ${r.errorName}`,
				`Code: ${r.code ?? '-'}`
			].join('\n')
		});
	};
}
