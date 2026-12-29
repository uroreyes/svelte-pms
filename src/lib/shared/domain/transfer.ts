import { TRANSFER_CHANNELS, type TransferChannel } from './enums';

export interface TransferOption {
	channel: TransferChannel;
	/** Payment QR to scan for this channel, or null when none is uploaded. */
	qrId: string | null;
	/** Bank account text. Only set on the BANK option. */
	details: string | null;
}

export interface TransferInstructions {
	/** Hotel inbox the guest sends the transfer proof to. */
	email: string;
	options: TransferOption[];
}

export interface TransferConfig {
	paymentEmail: string;
	bankDetails: string;
	qrs: readonly { id: string; channel: TransferChannel }[];
}

/**
 * What an online guest can pay by transfer. Null when no inbox is set or no
 * channel is usable. GCASH needs a QR; BANK needs a QR or non-blank bank text.
 */
export function transferInstructions(cfg: TransferConfig): TransferInstructions | null {
	const email = cfg.paymentEmail.trim();
	if (email === '') return null;

	const details = cfg.bankDetails.trim();
	const options: TransferOption[] = [];
	for (const channel of TRANSFER_CHANNELS) {
		const qrId = cfg.qrs.find((q) => q.channel === channel)?.id ?? null;
		if (channel === 'GCASH') {
			if (qrId !== null) options.push({ channel, qrId, details: null });
			continue;
		}
		if (qrId !== null || details !== '') {
			options.push({ channel, qrId, details: details === '' ? null : details });
		}
	}
	return options.length === 0 ? null : { email, options };
}

/** Transaction codes are retyped with stray spaces, separators and mixed case; all spellings must collide. */
export function normalizeReference(raw: string): string {
	return raw.replace(/[\s\-_/]+/g, '').toUpperCase();
}

/** Base-less path of the public QR image for a property. */
export function paymentQrPath(slug: string, id: string): string {
	return `/api/public/payment-qr?property=${encodeURIComponent(slug)}&id=${encodeURIComponent(id)}`;
}

/** One line of the bank account text; `label` is null when the line is not "Label: value". */
export interface DetailRow {
	label: string | null;
	value: string;
}

/** Splits hotel-entered bank text into rows so each value can be read and copied on its own. */
export function bankDetailRows(details: string): DetailRow[] {
	return details
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '')
		.map((line) => {
			const match = /^([^:]{1,40}):\s+(.+)$/.exec(line);
			return match ? { label: match[1]!.trim(), value: match[2]! } : { label: null, value: line };
		});
}
