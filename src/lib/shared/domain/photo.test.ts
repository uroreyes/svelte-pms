import { describe, expect, it } from 'vitest';
import {
	MAX_PHOTO_BASE64,
	MAX_UPLOAD_BODY_BYTES,
	photoPath,
	sniffImageType
} from './photo';

const bytes = (...values: number[]) => Uint8Array.from(values);
const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

describe('sniffImageType', () => {
	it('recognises JPEG, PNG and WebP by magic bytes', () => {
		expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00))).toBe('image/jpeg');
		expect(sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00))).toBe(
			'image/png'
		);
		expect(sniffImageType(new Uint8Array([...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBP')]))).toBe(
			'image/webp'
		);
	});

	it('rejects SVG, GIF, RIFF-WAVE, empty and truncated input', () => {
		expect(sniffImageType(ascii('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
		expect(sniffImageType(ascii('GIF89a'))).toBeNull();
		expect(sniffImageType(new Uint8Array([...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE')]))).toBeNull();
		expect(sniffImageType(new Uint8Array())).toBeNull();
		expect(sniffImageType(bytes(0xff, 0xd8))).toBeNull();
	});
});

describe('photo limits', () => {
	it('keeps the base64 upload inside the body limit with headroom for the JSON envelope', () => {
		expect(MAX_PHOTO_BASE64 + 1024).toBeLessThanOrEqual(MAX_UPLOAD_BODY_BYTES);
		expect(MAX_UPLOAD_BODY_BYTES).toBeLessThan(512 * 1024);
	});
});

describe('photoPath', () => {
	it('builds the base-less public photo URL', () => {
		expect(photoPath('harbor-house', 'abc')).toBe('/api/public/photo?property=harbor-house&id=abc');
	});
});
