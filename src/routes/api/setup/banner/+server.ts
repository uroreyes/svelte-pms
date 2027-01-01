import { staffCommand } from '$lib/server/cqrs/endpoint';
import { MAX_UPLOAD_BODY_BYTES } from '$lib/shared/domain/photo';
import { UpdateBanner } from '$lib/features/setup/update-banner/contract';
import { updateBanner } from '$lib/features/setup/update-banner/handler.server';

export const POST = staffCommand(UpdateBanner, updateBanner, { maxBodyBytes: MAX_UPLOAD_BODY_BYTES });
