/** Room and policy texts shared by the hotel and room pages, and the address of a room's page. */
import type { HotelView } from './get-hotel/contract';

type Room = HotelView['roomTypes'][number];

function nameKey(name: string): string {
	return name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

/** Readable key from the name; the id when the name gives none or two rooms would share it. */
function roomKey(room: Pick<Room, 'id' | 'name'>, all: readonly Pick<Room, 'id' | 'name'>[]): string {
	const key = nameKey(room.name);
	return key && all.every((other) => other.id === room.id || nameKey(other.name) !== key) ? key : room.id;
}

/** Base-less path: wrap in `appPath()`. */
export function roomPath(slug: string, room: Pick<Room, 'id' | 'name'>, all: readonly Pick<Room, 'id' | 'name'>[]): string {
	return `/book/${slug}/rooms/${roomKey(room, all)}`;
}

/** The id always works too, so a link by id survives a rename. */
export function findRoom<R extends Pick<Room, 'id' | 'name'>>(rooms: readonly R[], key: string): R | null {
	return rooms.find((r) => r.id === key || roomKey(r, rooms) === key) ?? null;
}

export function roomFacts(room: Pick<Room, 'sizeSqm' | 'bedType' | 'maxOccupancy'>): string {
	return [room.sizeSqm ? `${room.sizeSqm} m²` : '', room.bedType, `Sleeps ${room.maxOccupancy}`].filter(Boolean).join(' · ');
}

/** [title, text] of every policy the hotel filled in. */
export function policyRows(p: HotelView['property']): [string, string][] {
	const rows: [string, string][] = [
		['Check-in', p.checkInTime],
		['Check-out', p.checkOutTime],
		['Children', p.childPolicy],
		['Extra beds', p.extraBedPolicy],
		['Pets', p.petPolicy]
	];
	return rows.filter(([, text]) => text);
}

/** "2 adults, 1 child, 1 room" */
export function partyText(adults: number, children: number, rooms: number): string {
	const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	return [count(adults, 'adult', 'adults'), children ? count(children, 'child', 'children') : '', count(rooms, 'room', 'rooms')].filter(Boolean).join(', ');
}
