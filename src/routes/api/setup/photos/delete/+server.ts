import { staffCommand } from '$lib/server/cqrs/endpoint';
import { DeletePhoto } from '$lib/features/setup/delete-photo/contract';
import { deletePhoto } from '$lib/features/setup/delete-photo/handler.server';

export const POST = staffCommand(DeletePhoto, deletePhoto);
