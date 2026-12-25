import { staffCommand } from '$lib/server/cqrs/endpoint';
import { UpdateRoomType } from '$lib/features/setup/update-room-type/contract';
import { updateRoomType } from '$lib/features/setup/update-room-type/handler.server';

export const POST = staffCommand(UpdateRoomType, updateRoomType);
