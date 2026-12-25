import { publicCommand } from '$lib/server/cqrs/endpoint';
import { HoldRooms } from '$lib/features/booking-engine/hold-rooms/contract';
import { holdRooms } from '$lib/features/booking-engine/hold-rooms/handler.server';

export const POST = publicCommand(HoldRooms, holdRooms, { rate: { limit: 30, windowMs: 60_000 } });
