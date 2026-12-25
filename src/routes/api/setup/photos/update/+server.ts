import { staffCommand } from '$lib/server/cqrs/endpoint';
import { UpdatePhoto } from '$lib/features/setup/update-photo/contract';
import { updatePhoto } from '$lib/features/setup/update-photo/handler.server';

export const POST = staffCommand(UpdatePhoto, updatePhoto);
