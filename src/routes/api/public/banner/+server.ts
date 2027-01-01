import { publicFile } from '$lib/server/cqrs/endpoint';
import { GetBannerImage } from '$lib/features/booking-engine/get-banner-image/contract';
import { getBannerImage } from '$lib/features/booking-engine/get-banner-image/handler.server';

export const GET = publicFile(GetBannerImage, getBannerImage, { rate: { limit: 600, windowMs: 60_000 } });
