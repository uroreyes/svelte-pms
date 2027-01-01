/** Hotel page banner — edited in Setup, read by the public booking page, against a real Postgres. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DB } from './db/client';
import { executeCommand, executePublicQuery, executeQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { makeProperty, NOW, openTestDb, TEST_DB_URL, type Fixture } from './testkit';
import type { StaffRole } from '$lib/shared/domain/enums';
import { UpdateBanner } from '$lib/features/setup/update-banner/contract';
import { updateBanner } from '$lib/features/setup/update-banner/handler.server';
import { GetSetup } from '$lib/features/setup/get-setup/contract';
import { getSetup } from '$lib/features/setup/get-setup/handler.server';
import { GetHotel } from '$lib/features/booking-engine/get-hotel/contract';
import { getHotel } from '$lib/features/booking-engine/get-hotel/handler.server';
import { GetBannerImage } from '$lib/features/booking-engine/get-banner-image/contract';
import { getBannerImage } from '$lib/features/booking-engine/get-banner-image/handler.server';

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const TEXT = { enabled: true, headline: 'Stay longer', body: 'Ask about weekly rates.', buttonLabel: 'See rooms' };

const save = (f: Fixture, input: Record<string, unknown>, role: StaffRole = 'ADMIN') =>
	executeCommand(UpdateBanner, updateBanner, { ...TEXT, ...input }, { db, actor: { ...f.admin, role }, now: NOW });
const hotel = (f: Fixture) => executePublicQuery(GetHotel, getHotel, { property: f.slug }, { db, now: NOW });
const setup = (f: Fixture) => executeQuery(GetSetup, getSetup, {}, { db, actor: f.admin, now: NOW });
const image = (slug: string, id: string) => executePublicQuery(GetBannerImage, getBannerImage, { property: slug, id }, { db, now: NOW });
async function code(p: Promise<unknown>) {
	const e = await p.then(() => null, (x: unknown) => x);
	expect(e).toBeInstanceOf(DomainError);
	return (e as DomainError).code;
}

describe.skipIf(!TEST_DB_URL)('hotel banner (integration)', () => {
	it('is absent until saved, then shown to guests and to Setup', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		expect((await hotel(f)).banner).toBeNull();
		await save(f, {});
		const { enabled: _e, ...shown } = TEXT;
		expect((await hotel(f)).banner).toEqual({ ...shown, imageId: null });
		expect((await setup(f)).property.banner).toEqual({ ...TEXT, imageId: null });
	});

	it('hides a switched-off banner from guests but keeps its text', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		await save(f, { enabled: false });
		expect((await hotel(f)).banner).toBeNull();
		expect((await setup(f)).property.banner.headline).toBe('Stay longer');
	});

	it('keeps the image across text edits, gives a new image a new id and can remove it', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		await save(f, { imageData: JPEG.toString('base64') });
		const first = (await hotel(f)).banner!.imageId!;
		const served = await image(f.slug, first);
		expect(served.contentType).toBe('image/jpeg');
		expect(Buffer.from(served.bytes).equals(JPEG)).toBe(true);

		await save(f, { headline: 'New words' });
		expect((await hotel(f)).banner!.imageId).toBe(first);

		await save(f, { imageData: JPEG.toString('base64') });
		expect((await hotel(f)).banner!.imageId).not.toBe(first);
		expect(await code(image(f.slug, first))).toBe('NOT_FOUND');

		await save(f, { removeImage: true });
		expect((await hotel(f)).banner!.imageId).toBeNull();
	});

	it('does not serve one hotel the image of another', async () => {
		const a = await makeProperty(db, [['Std', 10000, 1]]);
		const b = await makeProperty(db, [['Std', 10000, 1]]);
		await save(a, { imageData: JPEG.toString('base64') });
		expect(await code(image(b.slug, (await hotel(a)).banner!.imageId!))).toBe('NOT_FOUND');
		expect((await hotel(b)).banner).toBeNull();
	});

	it('rejects a shown banner without a headline, a non-image and staff without setup access', async () => {
		const f = await makeProperty(db, [['Std', 10000, 1]]);
		expect(await code(save(f, { headline: '  ' }))).toBe('VALIDATION');
		expect(await code(save(f, { imageData: Buffer.from('<svg/>').toString('base64') }))).toBe('VALIDATION');
		expect(await code(save(f, {}, 'POS'))).toBe('FORBIDDEN');
		expect((await hotel(f)).banner).toBeNull();
	});
});
