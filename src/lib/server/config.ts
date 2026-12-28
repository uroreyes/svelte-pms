/** Server configuration read from the environment (adapters only — handlers receive values). */
import { env } from '$env/dynamic/private';
import { parseKeyring, type PiiKeyring } from '$lib/server/security/crypto';
import { mailSettings, smtpMailer, type GuestMail } from '$lib/server/mail';
import { alertSinkFrom } from '$lib/server/observability/alert-mail';
import type { AlertSink } from '$lib/server/observability/report';

export function channelSecret(): string {
	const secret = env.CHANNEL_WEBHOOK_SECRET ?? '';
	if (secret.length < 32) throw new Error('CHANNEL_WEBHOOK_SECRET must be at least 32 characters');
	return secret;
}


let ring: PiiKeyring | undefined;

/** Memoized PII keyring; throws if the key is missing or malformed. */
export function piiKeyring(): PiiKeyring {
	ring ??= parseKeyring(env.PII_ENCRYPTION_KEY, env.PII_ENCRYPTION_PREVIOUS_KEYS);
	return ring;
}

const MAIL_VARS = ['SMTP_URL', 'MAIL_FROM', 'APP_URL'] as const;
let mail: GuestMail | null | undefined;

/** Memoized guest mail; null = mail off. Warns once (variable names only, never values) when partly configured. */
export function guestMail(): GuestMail | null {
	if (mail !== undefined) return mail;
	const settings = mailSettings(env);
	if (!settings) {
		if (MAIL_VARS.some((name) => env[name]?.trim())) {
			console.warn(`[mail] disabled: set ${MAIL_VARS.join(', ')} (SMTP_URL must be smtp:// or smtps://, APP_URL http or https)`);
		}
		mail = null;
	} else {
		mail = { send: smtpMailer(settings.url, settings.from), appUrl: settings.appUrl };
	}
	return mail;
}

/** Error alert sink: mail to ALERT_EMAIL (rule in alertSinkFrom). */
export function alertSink(): AlertSink | null {
	return alertSinkFrom(env.ALERT_EMAIL, guestMail());
}
