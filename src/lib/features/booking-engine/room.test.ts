import { describe, expect, it } from 'vitest';
import { findRoom, partyText, roomFacts, roomPath } from './room';

const rooms = [
	{ id: 'id-1', name: 'Deluxe King' },
	{ id: 'id-2', name: 'Suite Élégante & Spa' },
	{ id: 'id-3', name: 'Twin (A)' },
	{ id: 'id-4', name: 'Twin A' },
	{ id: 'id-5', name: '海景房' }
];

describe('room page address', () => {
	it('uses the room name', () => {
		expect(roomPath('harbor', rooms[0]!, rooms)).toBe('/book/harbor/rooms/deluxe-king');
		expect(roomPath('harbor', rooms[1]!, rooms)).toBe('/book/harbor/rooms/suite-elegante-spa');
	});

	it('falls back to the id for clashing or non-Latin names', () => {
		expect(roomPath('harbor', rooms[2]!, rooms)).toBe('/book/harbor/rooms/id-3');
		expect(roomPath('harbor', rooms[4]!, rooms)).toBe('/book/harbor/rooms/id-5');
	});

	it('finds every room by its own address and by id', () => {
		for (const room of rooms) {
			expect(findRoom(rooms, roomPath('h', room, rooms).split('/').pop()!)).toBe(room);
			expect(findRoom(rooms, room.id)).toBe(room);
		}
	});

	it('finds nothing for unknown or ambiguous names', () => {
		expect(findRoom(rooms, 'twin-a')).toBeNull();
		expect(findRoom(rooms, '')).toBeNull();
	});
});

it('lists only the facts that are known', () => {
	expect(roomFacts({ sizeSqm: 28, bedType: '1 king bed', maxOccupancy: 3 })).toBe('28 m² · 1 king bed · Sleeps 3');
	expect(roomFacts({ sizeSqm: null, bedType: '', maxOccupancy: 2 })).toBe('Sleeps 2');
});

it('describes the party, leaving out children when there are none', () => {
	expect(partyText(2, 0, 1)).toBe('2 adults, 1 room');
	expect(partyText(1, 1, 2)).toBe('1 adult, 1 child, 2 rooms');
});
