import { and, eq } from 'drizzle-orm';
import { invalid } from '$lib/server/cqrs/errors';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import { pgErrorCode } from '$lib/server/db/pg-errors';
import { paymentQr, property } from '$lib/server/db/schema';
import { sniffImageType } from '$lib/shared/domain/photo';
import type { UploadPaymentQr } from './contract';

export const uploadPaymentQr: CommandHandler<typeof UploadPaymentQr> = async (input, { db, actor }) => {
	const bytes = Buffer.from(input.imageData, 'base64');
	const contentType = sniffImageType(bytes);
	if (!contentType) throw invalid('Only JPEG, PNG or WebP images are accepted');

	// Serialises concurrent QR commands, so a channel never gets two inserts.
	await db.select({ id: property.id }).from(property).where(eq(property.id, actor.propertyId)).for('no key update');

	// Delete + insert rather than update: the new id busts the cached public URL.
	await db.delete(paymentQr).where(and(eq(paymentQr.propertyId, actor.propertyId), eq(paymentQr.channel, input.channel)));
	try {
		const [row] = await db
			.insert(paymentQr)
			.values({ propertyId: actor.propertyId, channel: input.channel, contentType, bytes })
			.returning({ id: paymentQr.id });
		return { paymentQrId: row!.id };
	} catch (e) {
		// A Drizzle error message echoes the params (the image bytes) into the server log.
		throw new Error(`payment QR insert failed (${pgErrorCode(e) ?? 'unknown'})`);
	}
};
