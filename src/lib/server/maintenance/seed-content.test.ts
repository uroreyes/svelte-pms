/** The committed demo photos must be uploadable as they are (no DB). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_GALLERY_PHOTOS, MAX_PHOTO_BYTES, sniffImageType } from '$lib/shared/domain/photo';
import { DEMO_PHOTOS } from './seed-content';

const dir = resolve(process.cwd(), 'scripts/demo-photos');
const credits = readFileSync(resolve(dir, 'CREDITS.md'), 'utf8');

describe('demo photos', () => {
	it.each(DEMO_PHOTOS.map((p) => p.file))('%s is a JPEG within the upload limit and credited', (file) => {
		const bytes = readFileSync(resolve(dir, file));
		expect(sniffImageType(bytes)).toBe('image/jpeg');
		expect(bytes.length).toBeLessThanOrEqual(MAX_PHOTO_BYTES);
		expect(credits).toContain(`| ${file} |`);
	});

	it('lists each file once, with alt text, within one gallery limit', () => {
		expect(new Set(DEMO_PHOTOS.map((p) => p.file)).size).toBe(DEMO_PHOTOS.length);
		for (const p of DEMO_PHOTOS) {
			expect(p.alt.length, p.file).toBeGreaterThan(0);
			expect(p.alt.length, p.file).toBeLessThanOrEqual(160);
			expect(DEMO_PHOTOS.filter((x) => x.roomType === p.roomType).length).toBeLessThanOrEqual(MAX_GALLERY_PHOTOS);
		}
	});
});
