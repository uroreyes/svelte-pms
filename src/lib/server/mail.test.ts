import { describe, expect, it } from 'vitest';
import { mailSettings } from './mail';

const ok = {
	SMTP_URL: 'smtp://mailpit:1025',
	MAIL_FROM: 'no-reply@pms.test',
	APP_URL: 'http://localhost:8088'
};

describe('mailSettings', () => {
	it('returns the settings when all three variables are set', () => {
		expect(mailSettings(ok)).toEqual({
			url: 'smtp://mailpit:1025',
			from: 'no-reply@pms.test',
			appUrl: 'http://localhost:8088'
		});
	});

	it.each(['SMTP_URL', 'MAIL_FROM', 'APP_URL'])('returns null when %s is missing or empty', (name) => {
		expect(mailSettings({ ...ok, [name]: undefined })).toBeNull();
		expect(mailSettings({ ...ok, [name]: '  ' })).toBeNull();
	});

	it.each(['mailpit:1025', 'smtp.example.com', 'http://x', 'smtp://a b'])('returns null for SMTP_URL %s', (url) => {
		expect(mailSettings({ ...ok, SMTP_URL: url })).toBeNull();
	});

	it.each(['ftp://pms.test', 'javascript:alert(1)', 'not a url'])('returns null for APP_URL %s', (appUrl) => {
		expect(mailSettings({ ...ok, APP_URL: appUrl })).toBeNull();
	});

	it('strips trailing slashes from APP_URL, keeping the base path', () => {
		expect(mailSettings({ ...ok, APP_URL: 'https://pms.test/pms//' })?.appUrl).toBe('https://pms.test/pms');
	});
});
