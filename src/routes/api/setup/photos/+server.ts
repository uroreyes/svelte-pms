import { staffCommand } from '$lib/server/cqrs/endpoint';
import { MAX_UPLOAD_BODY_BYTES } from '$lib/shared/domain/photo';
import { UploadPhoto } from '$lib/features/setup/upload-photo/contract';
import { uploadPhoto } from '$lib/features/setup/upload-photo/handler.server';

export const POST = staffCommand(UploadPhoto, uploadPhoto, { maxBodyBytes: MAX_UPLOAD_BODY_BYTES });
