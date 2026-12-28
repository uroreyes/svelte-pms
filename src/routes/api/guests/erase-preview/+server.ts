import { staffQuery } from '$lib/server/cqrs/endpoint';
import { GetErasePreview } from '$lib/features/guests/get-erase-preview/contract';
import { getErasePreview } from '$lib/features/guests/get-erase-preview/handler.server';

export const GET = staffQuery(GetErasePreview, getErasePreview);
