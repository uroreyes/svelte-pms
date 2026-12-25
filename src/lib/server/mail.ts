/** Guest e-mail transport (SMTP via nodemailer). Pure settings parsing + one adapter; no env access here. */
import nodemailer from 'nodemailer';

export type Mailer = (m: { to: string; subject: string; text: string }) => Promise<void>;

export interface GuestMail {
	send: Mailer;
	appUrl: string;
}

/** Returns null unless SMTP_URL, MAIL_FROM and an http(s) APP_URL are all set. APP_URL loses trailing slashes (it may include BASE_PATH). */
export function mailSettings(
	env: Record<string, string | undefined>
): { url: string; from: string; appUrl: string } | null {
	const url = env.SMTP_URL?.trim();
	const from = env.MAIL_FROM?.trim();
	const appUrl = env.APP_URL?.trim();
	if (!url || !from || !appUrl) return null;
	try {
		const protocol = new URL(appUrl).protocol;
		if (protocol !== 'http:' && protocol !== 'https:') return null;
		// A typo here would otherwise throw on every account page load.
		if (!/^smtps?:\/\//i.test(url)) return null;
		new URL(url);
	} catch {
		return null;
	}
	return { url, from, appUrl: appUrl.replace(/\/+$/, '') };
}

export function smtpMailer(url: string, from: string): Mailer {
	const transport = nodemailer.createTransport(url);
	return async ({ to, subject, text }) => {
		await transport.sendMail({ from, to, subject, text });
	};
}
