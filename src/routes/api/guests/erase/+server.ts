import { staffCommand } from '$lib/server/cqrs/endpoint';
import { EraseGuest } from '$lib/features/guests/erase-guest/contract';
import { eraseGuest } from '$lib/features/guests/erase-guest/handler.server';

export const POST = staffCommand(EraseGuest, eraseGuest);
