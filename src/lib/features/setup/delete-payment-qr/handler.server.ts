import { and, eq } from 'drizzle-orm';
import { notFound } from '$lib/server/cqrs/errors';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import { paymentQr, property } from '$lib/server/db/schema';
import type { DeletePaymentQr } from './contract';

export const deletePaymentQr: CommandHandler<typeof DeletePaymentQr> = async (input, { db, actor }) => {
	// Serialises concurrent QR commands (see uploadPaymentQr).
	await db.select({ id: property.id }).from(property).where(eq(property.id, actor.propertyId)).for('no key update');

	const [row] = await db
		.delete(paymentQr)
		.where(and(eq(paymentQr.propertyId, actor.propertyId), eq(paymentQr.channel, input.channel)))
		.returning({ channel: paymentQr.channel });
	if (!row) throw notFound('Payment QR');
	return { channel: row.channel };
};
