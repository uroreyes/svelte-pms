/** Accepted hotel photo types. The server stores the type it sniffs, never the client's claim. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

export const MAX_PHOTO_BYTES = 360 * 1024;
export const MAX_PHOTO_BASE64 = (MAX_PHOTO_BYTES / 3) * 4;
/** Must stay under adapter-node's 512K default body limit. */
export const MAX_UPLOAD_BODY_BYTES = 500 * 1024;
export const MAX_GALLERY_PHOTOS = 12;

export interface PhotoRef {
	id: string;
	alt: string;
}

const startsWith = (bytes: Uint8Array, magic: readonly number[], offset = 0): boolean =>
	bytes.length >= offset + magic.length && magic.every((b, i) => bytes[offset + i] === b);

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

/** Derives the image type from magic bytes. Anything else (SVG, GIF, HTML, empty, truncated) is null. */
export function sniffImageType(bytes: Uint8Array): PhotoType | null {
	if (startsWith(bytes, JPEG)) return 'image/jpeg';
	if (startsWith(bytes, PNG)) return 'image/png';
	if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return 'image/webp';
	return null;
}

/** Base-less path of the public photo endpoint; callers wrap it with appPath(). */
export function photoPath(slug: string, id: string): string {
	return `/api/public/photo?property=${slug}&id=${id}`;
}
