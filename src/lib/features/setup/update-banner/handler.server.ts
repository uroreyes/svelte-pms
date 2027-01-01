import { randomUUID } from 'node:crypto';
import { invalid } from '$lib/server/cqrs/errors';
import type { CommandHandler } from '$lib/server/cqrs/execute';
import { pgErrorCode } from '$lib/server/db/pg-errors';
import { banner } from '$lib/server/db/schema';
import { sniffImageType } from '$lib/shared/domain/photo';
import type { UpdateBanner } from './contract';

export const updateBanner: CommandHandler<typeof UpdateBanner> = async (input, { db, actor }) => {
	const { imageData, removeImage, ...text } = input;
	if (text.enabled && !text.headline) throw invalid('Add a headline to show the banner');

	let image: { imageId: string | null; contentType: string | null; bytes: Buffer | null } | undefined;
	if (imageData) {
		const bytes = Buffer.from(imageData, 'base64');
		const contentType = sniffImageType(bytes);
		if (!contentType) throw invalid('Only JPEG, PNG or WebP images are accepted');
		image = { imageId: randomUUID(), contentType, bytes };
	} else if (removeImage) {
		image = { imageId: null, contentType: null, bytes: null };
	}

	const values = { ...text, ...image };
	try {
		await db.insert(banner).values({ propertyId: actor.propertyId, ...values }).onConflictDoUpdate({ target: banner.propertyId, set: values });
	} catch (e) {
		// A Drizzle error message echoes the params (the image bytes) into the server log.
		throw new Error(`banner save failed (${pgErrorCode(e) ?? 'unknown'})`);
	}
	return { propertyId: actor.propertyId };
};
