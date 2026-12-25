/**
 * Sample hotel page content (texts + temporary photos) for ONE existing property. Every write goes through the
 * real slice handlers via executeCommand. Idempotent: fills only what is still empty, never overwrites.
 */
import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import type { DB } from '$lib/server/db/client';
import { photo, property, roomType } from '$lib/server/db/schema';
import { executeCommand } from '$lib/server/cqrs/execute';
import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
import { updatePropertySettings } from '$lib/features/setup/update-property-settings/handler.server';
import { UpdateRoomType } from '$lib/features/setup/update-room-type/contract';
import { updateRoomType } from '$lib/features/setup/update-room-type/handler.server';
import { UploadPhoto } from '$lib/features/setup/upload-photo/contract';
import { uploadPhoto } from '$lib/features/setup/upload-photo/handler.server';
import { DemoSeedRefused, resolveOperator } from './seed-demo';

/** Files in scripts/demo-photos/; roomType null = hotel gallery. Listed in gallery order. */
export const DEMO_PHOTOS: readonly { file: string; roomType: string | null; alt: string }[] = [
	{ file: 'hotel-1.jpg', roomType: null, alt: 'Long outdoor pool lined with palm trees and white hotel buildings' },
	{ file: 'hotel-2.jpg', roomType: null, alt: 'Pool terrace with white parasols and pairs of chairs between two pools' },
	{ file: 'hotel-3.jpg', roomType: null, alt: 'Narrow courtyard pool beside tall walls covered in climbing plants' },
	{ file: 'hotel-4.jpg', roomType: null, alt: 'Row of sun loungers with rolled towels under yellow parasols by a pool' },
	{ file: 'hotel-5.jpg', roomType: null, alt: 'Outdoor pool with red loungers and low modern buildings at dusk' },
	{ file: 'classic-double-1.jpg', roomType: 'Classic Double', alt: 'Double bed with white linen against a wood-panelled wall, next to a curtained window' },
	{ file: 'classic-double-2.jpg', roomType: 'Classic Double', alt: 'Compact wood-lined room with a double bed, wall-mounted TV and full-width window' },
	{ file: 'classic-double-3.jpg', roomType: 'Classic Double', alt: 'Bed with a curved wooden headboard, wall lamps, pink lilies and two wine glasses' },
	{ file: 'deluxe-king-1.jpg', roomType: 'Deluxe King', alt: 'Large bed with leather headboard and bench, facing glass doors to a balcony with a hill view' },
	{ file: 'deluxe-king-2.jpg', roomType: 'Deluxe King', alt: 'Bright bedroom with a large bed, armchair, grey rug and three curtained windows' },
	{ file: 'deluxe-king-3.jpg', roomType: 'Deluxe King', alt: 'Bedside table with a copper lamp and a white vase next to a sunny window' },
	{ file: 'family-suite-1.jpg', roomType: 'Family Suite', alt: 'Suite with a sleeping area behind a wooden TV divider, a desk and a round table' },
	{ file: 'family-suite-2.jpg', roomType: 'Family Suite', alt: 'Spacious bedroom with a large bed, corner windows, fireplace and wall-mounted TV' },
	{ file: 'family-suite-3.jpg', roomType: 'Family Suite', alt: 'White room with a bed, dining table with two chairs, floor lamp and patterned rug' }
];

const ROOM_CONTENT: readonly { name: string; description: string; bedType: string; sizeSqm: number }[] = [
	{ name: 'Classic Double', description: 'Sample: A quiet room for two with a queen bed and a rain shower.', bedType: 'Sample: 1 queen bed', sizeSqm: 20 },
	{ name: 'Deluxe King', description: 'Sample: A larger room with a king bed, a bathtub and a view of the harbor.', bedType: 'Sample: 1 king bed', sizeSqm: 28 },
	{ name: 'Family Suite', description: 'Sample: Two bedrooms and a kitchenette, with space for a family of five.', bedType: 'Sample: 1 king bed and 2 single beds', sizeSqm: 45 }
];

export async function seedDemoContent(
	db: DB,
	opts: { propertySlug: string; operatorEmail: string | null; photoDir: URL; now: Date }
): Promise<{ photos: number; skipped: string[] }> {
	const [p] = await db.select().from(property).where(eq(property.slug, opts.propertySlug));
	if (!p) throw new DemoSeedRefused('PROPERTY_NOT_FOUND', `Property "${opts.propertySlug}" not found`);
	const ctx = { db, actor: await resolveOperator(db, p.id, p.slug, opts.operatorEmail), now: opts.now };

	if (p.description === '') {
		await executeCommand(
			UpdatePropertySettings,
			updatePropertySettings,
			{
				name: p.name,
				address: p.address,
				currency: p.currency,
				timezone: p.timezone,
				roomPostingMode: p.roomPostingMode,
				description: 'Sample: A small hotel by the harbor with comfortable rooms, an outdoor pool and a friendly front desk.',
				facilities: p.facilities.length ? p.facilities : ['Sample: outdoor pool', 'Free Wi-Fi', 'Breakfast', 'Airport transfer'],
				checkInTime: p.checkInTime || 'Sample: from 2:00 PM',
				checkOutTime: p.checkOutTime || 'Sample: until 12:00 noon',
				importantInfo: p.importantInfo || 'Sample: Please bring a valid ID for check-in.',
				childPolicy: p.childPolicy || 'Sample: Children of all ages are welcome.',
				extraBedPolicy: p.extraBedPolicy || 'Sample: Extra beds are available on request.',
				petPolicy: p.petPolicy || 'Sample: Pets are not allowed.',
				bookingTerms: p.bookingTerms || 'Sample: Replace this text with the hotel\'s own booking terms.'
			},
			ctx
		);
	}

	const types = new Map((await db.select().from(roomType).where(eq(roomType.propertyId, p.id))).map((t) => [t.name, t]));
	const skipped: string[] = [];
	for (const content of ROOM_CONTENT) {
		const type = types.get(content.name);
		if (!type) {
			skipped.push(`${content.name}: room type not found`);
			continue;
		}
		if (type.description !== '') continue;
		await executeCommand(
			UpdateRoomType,
			updateRoomType,
			{ roomTypeId: type.id, description: content.description, bedType: type.bedType || content.bedType, sizeSqm: type.sizeSqm ?? content.sizeSqm },
			ctx
		);
	}

	const existing = await db.select({ roomTypeId: photo.roomTypeId }).from(photo).where(eq(photo.propertyId, p.id));
	const filled = new Set(existing.map((x) => x.roomTypeId));
	const uploads: { roomTypeId: string | null; alt: string; imageData: string }[] = [];
	for (const { file, roomType: typeName, alt } of DEMO_PHOTOS) {
		const roomTypeId = typeName === null ? null : types.get(typeName)?.id;
		if (roomTypeId === undefined || filled.has(roomTypeId)) continue;
		// Read every file before the first upload: a missing file must not leave a half-filled gallery.
		uploads.push({ roomTypeId, alt, imageData: await readFile(new URL(file, opts.photoDir), 'base64') });
	}
	for (const upload of uploads) await executeCommand(UploadPhoto, uploadPhoto, upload, ctx);

	return { photos: uploads.length, skipped };
}
