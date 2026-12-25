/** Browser only: re-encodes a picked image so it fits the upload limit. Re-encoding also strips EXIF/GPS. */
import { MAX_PHOTO_BYTES } from '$lib/shared/domain/photo';

/** Longest edge and JPEG qualities to try, best first. */
const ATTEMPTS = [
	{ edge: 1600, qualities: [0.85, 0.75, 0.65] },
	{ edge: 1200, qualities: [0.75, 0.6] },
	{ edge: 900, qualities: [0.7] }
];

function toBase64(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}

/** Base64 JPEG without a data: prefix. Throws when the file cannot be decoded or made small enough. */
export async function toUploadJpeg(file: File): Promise<string> {
	const bitmap = await createImageBitmap(file);
	try {
		const canvas = document.createElement('canvas');
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas is not available');
		for (const { edge, qualities } of ATTEMPTS) {
			const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
			canvas.width = Math.max(1, Math.round(bitmap.width * scale));
			canvas.height = Math.max(1, Math.round(bitmap.height * scale));
			// JPEG has no transparency; without this, transparent areas turn black.
			ctx.fillStyle = '#fff';
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
			for (const quality of qualities) {
				const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
				if (blob && blob.size <= MAX_PHOTO_BYTES) return await toBase64(blob);
			}
		}
		throw new Error('Image is too large');
	} finally {
		bitmap.close();
	}
}
