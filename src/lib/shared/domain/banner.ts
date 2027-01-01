/** The hotel page banner as read models carry it (never the image bytes). */
export interface BannerContent {
	headline: string;
	body: string;
	buttonLabel: string;
	imageId: string | null;
}

export const EMPTY_BANNER = { enabled: false, headline: '', body: '', buttonLabel: '', imageId: null };

/** Base-less path of the public banner image; callers wrap it with appPath(). */
export function bannerImagePath(slug: string, imageId: string): string {
	return `/api/public/banner?property=${slug}&id=${imageId}`;
}
