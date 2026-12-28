import { eq } from 'drizzle-orm';
import type { Executor } from '$lib/server/db/client';
import { paymentQr } from '$lib/server/db/schema';
import type { PropertyRow } from '$lib/server/domain/property';
import { transferInstructions, type TransferInstructions } from '$lib/shared/domain/transfer';

/** Transfer options for a property's booking page. Never reads QR image bytes. */
export async function loadTransferInstructions(
	db: Executor,
	p: PropertyRow
): Promise<TransferInstructions | null> {
	const qrs = await db
		.select({ id: paymentQr.id, channel: paymentQr.channel })
		.from(paymentQr)
		.where(eq(paymentQr.propertyId, p.id));
	return transferInstructions({
		paymentEmail: p.paymentEmail,
		bankDetails: p.bankTransferDetails,
		qrs
	});
}
