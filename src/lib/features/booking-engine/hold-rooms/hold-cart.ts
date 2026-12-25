import { send } from '$lib/shared/cqrs/client';
import type { ApiResult } from '$lib/shared/cqrs/contract';
import type { CartEntry } from '../wizard';
import { HoldRooms, type HeldRooms } from './contract';

/** Make the session's hold match the cart. */
export function holdCart(slug: string, holdId: string, checkIn: string, checkOut: string, rooms: CartEntry[]): Promise<ApiResult<HeldRooms>> {
	return send(HoldRooms, { property: slug, holdId, checkIn, checkOut, roomTypeIds: rooms.map((r) => r.roomTypeId) });
}
