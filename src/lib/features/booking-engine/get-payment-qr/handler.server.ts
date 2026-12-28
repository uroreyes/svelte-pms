import { and, eq } from 'drizzle-orm';
import type { PhotoType } from '$lib/shared/domain/photo';
import { paymentQr, property } from '$lib/server/db/schema';
import { notFound } from '$lib/server/cqrs/errors';
import type { PublicQueryHandler } from '$lib/server/cqrs/execute';
import type { GetPaymentQr } from './contract';

export const getPaymentQr: PublicQueryHandler<typeof GetPaymentQr> = async (input, { db }) => {
	const [row] = await db
		.select({ contentType: paymentQr.contentType, bytes: paymentQr.bytes })
		.from(paymentQr)
		.innerJoin(property, eq(property.id, paymentQr.propertyId))
		.where(and(eq(property.slug, input.property), eq(paymentQr.id, input.id)))
		.limit(1);
	if (!row) throw notFound('Payment QR');
	// CHECK payment_qr_type_ck limits the column to PhotoType.
	return { contentType: row.contentType as PhotoType, bytes: row.bytes };
};
