import { publicFile } from '$lib/server/cqrs/endpoint';
import { GetPhoto } from '$lib/features/booking-engine/get-photo/contract';
import { getPhoto } from '$lib/features/booking-engine/get-photo/handler.server';

export const GET = publicFile(GetPhoto, getPhoto, { rate: { limit: 600, windowMs: 60_000 } });
