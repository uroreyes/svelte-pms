/** Hotel page — photos, room/property content, public reads and demo content, against a real Postgres. */
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import type { DB } from './db/client';
import { auditEvent, photo, property, roomType } from './db/schema';
import { executeCommand, executePublicQuery, executeQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { makeProperty, NOW, openTestDb, TEST_DB_URL, TODAY, type Fixture } from './testkit';
import { DEMO_PHOTOS, seedDemoContent } from './maintenance/seed-content';
import { MAX_PHOTO_BASE64, MAX_PHOTO_BYTES } from '$lib/shared/domain/photo';
import type { StaffRole } from '$lib/shared/domain/enums';
import { UploadPhoto } from '$lib/features/setup/upload-photo/contract';
import { uploadPhoto } from '$lib/features/setup/upload-photo/handler.server';
import { UpdatePhoto } from '$lib/features/setup/update-photo/contract';
import { updatePhoto } from '$lib/features/setup/update-photo/handler.server';
import { DeletePhoto } from '$lib/features/setup/delete-photo/contract';
import { deletePhoto } from '$lib/features/setup/delete-photo/handler.server';
import { UpdateRoomType } from '$lib/features/setup/update-room-type/contract';
import { updateRoomType } from '$lib/features/setup/update-room-type/handler.server';
import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
import { updatePropertySettings } from '$lib/features/setup/update-property-settings/handler.server';
import { GetSetup } from '$lib/features/setup/get-setup/contract';
import { getSetup } from '$lib/features/setup/get-setup/handler.server';
import { GetHotel } from '$lib/features/booking-engine/get-hotel/contract';
import { getHotel } from '$lib/features/booking-engine/get-hotel/handler.server';
import { GetPhoto } from '$lib/features/booking-engine/get-photo/contract';
import { getPhoto } from '$lib/features/booking-engine/get-photo/handler.server';

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]);
const b64 = (bytes: Buffer) => bytes.toString('base64');

const as = (f: Fixture, role: StaffRole = 'ADMIN') => ({ db, actor: { ...f.admin, role }, now: NOW });
async function code(p: Promise<unknown>) {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return (e as DomainError).code;
}

const upload = (f: Fixture, roomTypeId: string | null = null, alt = '', bytes = JPEG) =>
	executeCommand(UploadPhoto, uploadPhoto, { roomTypeId, alt, imageData: b64(bytes) }, as(f));
const update = (f: Fixture, input: unknown, role?: StaffRole) => executeCommand(UpdatePhoto, updatePhoto, input, as(f, role));
const remove = (f: Fixture, photoId: string, role?: StaffRole) => executeCommand(DeletePhoto, deletePhoto, { photoId }, as(f, role));
const roomContent = (f: Fixture, roomTypeId: string, description = 'Quiet', role?: StaffRole) =>
	executeCommand(UpdateRoomType, updateRoomType, { roomTypeId, description, bedType: '1 king', sizeSqm: 28 }, as(f, role));
const hotel = (f: Fixture) => executePublicQuery(GetHotel, getHotel, { property: f.slug }, { db, now: NOW });
const readPhoto = (slug: string, id: string) => executePublicQuery(GetPhoto, getPhoto, { property: slug, id }, { db, now: NOW });
const photoRows = (f: Fixture) => db.select().from(photo).where(eq(photo.propertyId, f.propertyId)).orderBy(asc(photo.sortOrder), asc(photo.createdAt));
const audits = (f: Fixture) => db.select().from(auditEvent).where(eq(auditEvent.propertyId, f.propertyId));
const settings = (f: Fixture, extra: Record<string, unknown>) =>
	executeCommand(UpdatePropertySettings, updatePropertySettings, { name: 'Harbor', address: '1 Quay', currency: 'USD', timezone: 'UTC', roomPostingMode: 'NIGHTLY', ...extra }, as(f));

describe.skipIf(!TEST_DB_URL)('photo upload (integration)', () => {
	it.each([
		['image/jpeg', JPEG],
		['image/png', PNG],
		['image/webp', WEBP]
	])('stores %s from the magic bytes and serves the same bytes publicly', async (contentType, bytes) => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		const { photoId } = await upload(f, null, '  Pool  ', bytes);
		const [row] = await photoRows(f);
		expect(row).toMatchObject({ id: photoId, roomTypeId: null, contentType, alt: 'Pool', sortOrder: 0 });
		const served = await readPhoto(f.slug, photoId);
		expect(served.contentType).toBe(contentType);
		expect(Buffer.from(served.bytes).equals(bytes)).toBe(true);
	});

	it('rejects SVG and oversized data with VALIDATION, leaving no photo and no audit row', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		expect(await code(upload(f, null, '', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')))).toBe('VALIDATION');
		const big = Buffer.concat([JPEG, Buffer.alloc(MAX_PHOTO_BYTES + 3 - JPEG.length)]);
		expect(b64(big).length).toBeGreaterThan(MAX_PHOTO_BASE64);
		expect(await code(upload(f, null, '', big))).toBe('VALIDATION');
		expect(await photoRows(f)).toHaveLength(0);
		expect(await audits(f)).toHaveLength(0);
	});

	it('accepts a photo of exactly the size limit', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		await upload(f, null, '', Buffer.concat([JPEG, Buffer.alloc(MAX_PHOTO_BYTES - JPEG.length)]));
		expect((await photoRows(f))[0]!.bytes.length).toBe(MAX_PHOTO_BYTES);
	});

	it('puts a room photo in that room gallery only', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1], ['Dlx', 20000, 1]]);
		const [std, dlx] = f.types;
		const h = await upload(f, null, 'Lobby');
		const a = await upload(f, std!.id, 'Bed');
		const b = await upload(f, std!.id, 'Bath');
		expect((await photoRows(f)).filter((r) => r.roomTypeId === std!.id).map((r) => [r.id, r.sortOrder])).toEqual([[a.photoId, 0], [b.photoId, 1]]);
		const view = await hotel(f);
		expect(view.photos).toEqual([{ id: h.photoId, alt: 'Lobby' }]);
		const stdPhotos = [{ id: a.photoId, alt: 'Bed' }, { id: b.photoId, alt: 'Bath' }];
		expect(view.roomTypes.map((t) => [t.id, t.photos])).toEqual([[std!.id, stdPhotos], [dlx!.id, []]]);
		const setup = await executeQuery(GetSetup, getSetup, {}, as(f));
		expect(setup.property.photos).toEqual(view.photos);
		expect(setup.roomTypes.find((t) => t.id === std!.id)!.photos).toEqual(stdPhotos);
	});

	it('holds 12 per gallery, counted separately for the hotel and each room', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1], ['Dlx', 20000, 1]]);
		for (let i = 0; i < 12; i++) await upload(f);
		expect(await code(upload(f))).toBe('CONFLICT');
		await upload(f, f.types[0]!.id);
		await upload(f, f.types[1]!.id);
		expect(await photoRows(f)).toHaveLength(14);
		expect(await audits(f)).toHaveLength(14);
	});

	it('lets exactly one of two concurrent uploads take the last slot', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		for (let i = 0; i < 11; i++) await upload(f);
		const results = await Promise.allSettled([upload(f), upload(f)]);
		expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
		expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'CONFLICT' });
		expect((await photoRows(f)).map((r) => r.sortOrder)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
	});

	it('replaces an insert failure with an error that carries no image bytes', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		// Postgres refuses NUL in text, so the insert itself fails while its params hold the bytes.
		const e = await upload(f, null, 'a\u0000b').then(() => null, (x: unknown) => x as Error);
		expect(e?.message).toBe('photo insert failed (22021)');
		expect(e?.cause).toBeUndefined();
		expect(Object.keys(e!)).toEqual([]);
		expect(await photoRows(f)).toHaveLength(0);
		expect(await audits(f)).toHaveLength(0);
	});

	it('audits uploads with the image data redacted', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		const h = await upload(f);
		await upload(f, f.types[0]!.id);
		const rows = await audits(f);
		expect(rows.map((r) => r.command)).toEqual(['setup.uploadPhoto', 'setup.uploadPhoto']);
		for (const r of rows) {
			expect(r.input).toMatchObject({ imageData: '[redacted]' });
			expect(JSON.stringify(r)).not.toContain(b64(JPEG));
		}
		expect(rows.map((r) => [r.entityType, r.entityId]).sort()).toEqual([['photo', h.photoId], ['roomType', f.types[0]!.id]]);
	});
});

describe.skipIf(!TEST_DB_URL)('photo order, alt and delete (integration)', () => {
	async function three() {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		const ids: string[] = [];
		for (const alt of ['a', 'b', 'c']) ids.push((await upload(f, null, alt)).photoId);
		const order = async () => (await hotel(f)).photos.map((p) => p.alt).join('');
		return { f, ids, order };
	}

	it('moves earlier and later within the gallery, and does nothing at either end', async () => {
		const { f, ids, order } = await three();
		const room = await upload(f, f.types[0]!.id, 'r');
		await update(f, { photoId: ids[2], move: 'earlier' });
		expect(await order()).toBe('acb');
		await update(f, { photoId: ids[0], move: 'later' });
		expect(await order()).toBe('cab');
		await update(f, { photoId: ids[2], move: 'earlier' }); // c is first
		await update(f, { photoId: ids[1], move: 'later' }); // b is last
		expect(await order()).toBe('cab');
		expect((await photoRows(f)).find((r) => r.id === room.photoId)!.sortOrder).toBe(0);
	});

	it('keeps alt when omitted and clears it with an empty string', async () => {
		const { f, ids, order } = await three();
		await update(f, { photoId: ids[1], move: 'earlier' });
		expect(await order()).toBe('bac');
		await update(f, { photoId: ids[1], alt: '' });
		expect((await hotel(f)).photos.map((p) => p.alt)).toEqual(['', 'a', 'c']);
	});

	it('deletes only that row and audits it', async () => {
		const { f, ids, order } = await three();
		expect(await remove(f, ids[1]!)).toEqual({ photoId: ids[1] });
		expect(await order()).toBe('ac');
		expect(await code(readPhoto(f.slug, ids[1]!))).toBe('NOT_FOUND');
		expect((await audits(f)).filter((r) => r.command === 'setup.deletePhoto').map((r) => [r.entityType, r.entityId])).toEqual([['photo', ids[1]]]);
	});
});

describe.skipIf(!TEST_DB_URL)('tenant isolation and roles (integration)', () => {
	it("answers NOT_FOUND for another property's room type and photo, changing nothing", async () => {
		const a = await makeProperty(db, [['Std', 10000, 1]]);
		const b = await makeProperty(db, [['Std', 10000, 1]]);
		const { photoId } = await upload(a, null, 'mine');
		const before = await photoRows(a);
		expect(await code(upload(b, a.types[0]!.id))).toBe('NOT_FOUND');
		expect(await code(roomContent(b, a.types[0]!.id))).toBe('NOT_FOUND');
		expect(await code(update(b, { photoId, alt: 'theirs', move: 'later' }))).toBe('NOT_FOUND');
		expect(await code(remove(b, photoId))).toBe('NOT_FOUND');
		expect(await code(readPhoto(b.slug, photoId))).toBe('NOT_FOUND');
		expect(await photoRows(a)).toEqual(before);
		expect(await photoRows(b)).toHaveLength(0);
		const [type] = await db.select().from(roomType).where(eq(roomType.id, a.types[0]!.id));
		expect(type!.description).toBe('');
		expect(await audits(b)).toHaveLength(0);
	});

	it('shows only its own photos and room types on the hotel page', async () => {
		const a = await makeProperty(db, [['Std', 10000, 1]]);
		const b = await makeProperty(db, [['Std', 10000, 1]]);
		const mine = await upload(a, null, 'a');
		await upload(b, null, 'b');
		await upload(b, b.types[0]!.id, 'b-room');
		const view = await hotel(a);
		expect(view.photos).toEqual([{ id: mine.photoId, alt: 'a' }]);
		expect(view.roomTypes.map((t) => [t.id, t.photos])).toEqual([[a.types[0]!.id, []]]);
	});

	it('forbids FRONT_DESK and POS on all four photo and room commands', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		const { photoId } = await upload(f);
		for (const role of ['FRONT_DESK', 'POS'] as const) {
			expect(await code(executeCommand(UploadPhoto, uploadPhoto, { roomTypeId: null, imageData: b64(JPEG) }, as(f, role))), role).toBe('FORBIDDEN');
			expect(await code(update(f, { photoId, alt: 'x' }, role)), role).toBe('FORBIDDEN');
			expect(await code(remove(f, photoId, role)), role).toBe('FORBIDDEN');
			expect(await code(roomContent(f, f.types[0]!.id, 'x', role)), role).toBe('FORBIDDEN');
		}
		expect((await photoRows(f)).map((r) => [r.id, r.alt])).toEqual([[photoId, '']]);
		expect(await audits(f)).toHaveLength(1);
	});
});

describe.skipIf(!TEST_DB_URL)('hotel page content (integration)', () => {
	const content = {
		description: 'By the sea',
		facilities: ['Pool', 'Wi-Fi'],
		checkInTime: '2 PM',
		checkOutTime: '12 noon',
		importantInfo: 'Bring ID',
		childPolicy: 'Welcome',
		extraBedPolicy: 'On request',
		petPolicy: 'No pets',
		bookingTerms: 'Pay on arrival'
	};

	it('keeps omitted fields, clears on empty values, and never exposes bank details', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		await settings(f, { ...content, bankTransferDetails: 'IBAN SECRET-123' });
		await settings(f, {});
		const view = await hotel(f);
		expect(view.today).toBe(TODAY);
		expect(view.property).toEqual({ name: 'Harbor', address: '1 Quay', currency: 'USD', ...content });
		expect(JSON.stringify(view)).not.toContain('SECRET-123');
		expect((await executeQuery(GetSetup, getSetup, {}, as(f))).property).toMatchObject(content);

		await settings(f, { description: '', facilities: [] });
		expect((await hotel(f)).property).toMatchObject({ description: '', facilities: [], petPolicy: 'No pets' });
		const [p] = await db.select().from(property).where(eq(property.id, f.propertyId));
		expect(p!.bankTransferDetails).toBe('IBAN SECRET-123');
	});

	it('saves room content, orders rooms by rate and validates the size', async () => {
		const f = await makeProperty(db, [['Dear', 20000, 1], ['Cheap', 10000, 1]]);
		const dear = f.types[0]!.id;
		expect(await roomContent(f, dear, '  Sea view  ')).toEqual({ roomTypeId: dear });
		const view = await hotel(f);
		expect(view.roomTypes.map((t) => t.name)).toEqual(['Cheap', 'Dear']);
		expect(view.roomTypes[1]).toMatchObject({ description: 'Sea view', bedType: '1 king', sizeSqm: 28, maxOccupancy: 3 });
		const setup = await executeQuery(GetSetup, getSetup, {}, as(f));
		expect(setup.roomTypes.find((t) => t.id === dear)).toMatchObject({ description: 'Sea view', bedType: '1 king', sizeSqm: 28 });
		for (const sizeSqm of [0, 1001, 2.5]) {
			expect(await code(executeCommand(UpdateRoomType, updateRoomType, { roomTypeId: dear, description: '', bedType: '', sizeSqm }, as(f)))).toBe('VALIDATION');
		}
		expect((await audits(f)).map((r) => [r.command, r.entityType, r.entityId])).toEqual([['setup.updateRoomType', 'roomType', dear]]);
	});

	it('answers NOT_FOUND for an unknown property', async () => {
		expect(await code(executePublicQuery(GetHotel, getHotel, { property: 'no-such-hotel-zz' }, { db, now: NOW }))).toBe('NOT_FOUND');
	});
});

describe.skipIf(!TEST_DB_URL)('demo content seed (integration)', () => {
	const seed = (f: Fixture) =>
		seedDemoContent(db, { propertySlug: f.slug, operatorEmail: null, photoDir: pathToFileURL(resolve(process.cwd(), 'scripts/demo-photos') + '/'), now: NOW });

	it('fills empty content once and adds nothing on the second run', async () => {
		const f = await makeProperty(db, [['Classic Double', 10000, 1], ['Deluxe King', 15000, 1], ['Family Suite', 20000, 1]]);
		expect(await seed(f)).toEqual({ photos: DEMO_PHOTOS.length, skipped: [] });
		const view = await hotel(f);
		const { name: _n, address: _a, currency: _c, facilities, ...texts } = view.property;
		for (const [key, value] of Object.entries(texts)) expect(value, key).toMatch(/^Sample: /);
		expect(facilities[0]).toBe('Sample: outdoor pool');
		for (const t of view.roomTypes) expect(t.description, t.name).toMatch(/^Sample: /);
		expect(view.photos.map((p) => p.alt)).toEqual(DEMO_PHOTOS.filter((p) => p.roomType === null).map((p) => p.alt));
		for (const t of view.roomTypes) expect(t.photos.map((p) => p.alt)).toEqual(DEMO_PHOTOS.filter((p) => p.roomType === t.name).map((p) => p.alt));

		const written = (await audits(f)).length;
		expect(await seed(f)).toEqual({ photos: 0, skipped: [] });
		expect(await photoRows(f)).toHaveLength(DEMO_PHOTOS.length);
		expect(await audits(f)).toHaveLength(written);
	});

	it('never overwrites existing content or galleries and reports missing room types', async () => {
		const f = await makeProperty(db, [['Classic Double', 10000, 1], ['Deluxe King', 15000, 1]]);
		await settings(f, { description: 'Our own words' });
		await roomContent(f, f.types[1]!.id, 'Our own room');
		const own = await upload(f, null, 'ours');

		const result = await seed(f);
		expect(result.skipped).toEqual(['Family Suite: room type not found']);
		expect(result.photos).toBe(DEMO_PHOTOS.filter((p) => p.roomType === 'Classic Double' || p.roomType === 'Deluxe King').length);
		const view = await hotel(f);
		expect(view.property).toMatchObject({ description: 'Our own words', checkInTime: '', facilities: [] });
		expect(view.photos).toEqual([{ id: own.photoId, alt: 'ours' }]);
		expect(view.roomTypes.find((t) => t.name === 'Deluxe King')).toMatchObject({ description: 'Our own room', bedType: '1 king', sizeSqm: 28 });
	});
});
