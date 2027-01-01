import { describe, expect, it } from 'vitest';
import { clampParty, guestLimits, limitText, OCCUPANCY_DEFAULTS, occupancyProblem, widestLimits, type OccupancyLimits } from './occupancy';

const plain: OccupancyLimits = { maxOccupancy: 6, maxAdults: null, maxChildren: null };
const TOTAL = 'Guest limit exceeded: up to 6 guests per room, adults and children together';

describe('occupancy defaults', () => {
	it('new room types default to 6 guests with 4 included', () => {
		expect(OCCUPANCY_DEFAULTS).toEqual({ max: 6, included: 4 });
	});
});

describe('occupancyProblem — total guests', () => {
	it('accepts a party under, exactly at and one below the maximum', () => {
		expect(occupancyProblem(plain, { adults: 2, children: 0 })).toBeNull();
		expect(occupancyProblem(plain, { adults: 4, children: 2 })).toBeNull();
		expect(occupancyProblem(plain, { adults: 3, children: 3 })).toBeNull();
		expect(occupancyProblem(plain, { adults: 6, children: 0 })).toBeNull();
	});

	it('rejects one guest over the maximum, whatever the mix', () => {
		expect(occupancyProblem(plain, { adults: 4, children: 3 })).toBe(TOTAL);
		expect(occupancyProblem(plain, { adults: 7, children: 0 })).toBe(TOTAL);
	});

	it('sums adults and children together', () => {
		expect(occupancyProblem(plain, { adults: 4, children: 2 })).toBeNull();
		expect(occupancyProblem(plain, { adults: 5, children: 2 })).toBe(TOTAL);
	});

	it('uses the singular for a one-guest room', () => {
		const solo: OccupancyLimits = { maxOccupancy: 1, maxAdults: null, maxChildren: null };
		expect(occupancyProblem(solo, { adults: 2, children: 0 })).toBe('Guest limit exceeded: up to 1 guest per room, adults and children together');
	});
});

describe('occupancyProblem — separate caps', () => {
	it('rejects adults over the adult cap even when the total is allowed', () => {
		const capped: OccupancyLimits = { maxOccupancy: 6, maxAdults: 2, maxChildren: null };
		expect(occupancyProblem(capped, { adults: 3, children: 0 })).toBe('Adult limit exceeded: up to 2 adults per room');
		expect(occupancyProblem(capped, { adults: 2, children: 3 })).toBeNull();
	});

	it('rejects children over the child cap', () => {
		const capped: OccupancyLimits = { maxOccupancy: 6, maxAdults: null, maxChildren: 1 };
		expect(occupancyProblem(capped, { adults: 1, children: 2 })).toBe('Child limit exceeded: up to 1 child per room');
		expect(occupancyProblem(capped, { adults: 4, children: 1 })).toBeNull();
	});

	it('uses the singular for a cap of one adult', () => {
		const capped: OccupancyLimits = { maxOccupancy: 6, maxAdults: 1, maxChildren: null };
		expect(occupancyProblem(capped, { adults: 2, children: 0 })).toBe('Adult limit exceeded: up to 1 adult per room');
	});

	it('a child cap of 0 refuses any child', () => {
		const noKids: OccupancyLimits = { maxOccupancy: 6, maxAdults: null, maxChildren: 0 };
		expect(occupancyProblem(noKids, { adults: 1, children: 1 })).toBe('No children in this room');
		expect(occupancyProblem(noKids, { adults: 4, children: 0 })).toBeNull();
	});

	it('checks the total before the caps, and adults before children', () => {
		const both: OccupancyLimits = { maxOccupancy: 6, maxAdults: 2, maxChildren: 2 };
		expect(occupancyProblem(both, { adults: 2, children: 2 })).toBeNull();
		expect(occupancyProblem(both, { adults: 3, children: 2 })).toBe('Adult limit exceeded: up to 2 adults per room');
		expect(occupancyProblem(both, { adults: 3, children: 4 })).toBe(TOTAL);
		expect(occupancyProblem({ maxOccupancy: 6, maxAdults: 1, maxChildren: 0 }, { adults: 2, children: 1 })).toBe(
			'Adult limit exceeded: up to 1 adult per room'
		);
	});
});

describe('guestLimits', () => {
	it('gives each counter the most it may take given the other', () => {
		expect(guestLimits(plain, { adults: 2, children: 1 })).toEqual({ adults: 5, children: 4 });
	});

	it('respects the caps', () => {
		const capped: OccupancyLimits = { maxOccupancy: 6, maxAdults: 2, maxChildren: 1 };
		expect(guestLimits(capped, { adults: 1, children: 1 })).toEqual({ adults: 2, children: 1 });
	});

	it('never drops adults below 1 and children below 0', () => {
		expect(guestLimits(plain, { adults: 0, children: 6 })).toEqual({ adults: 1, children: 6 });
		expect(guestLimits(plain, { adults: 6, children: 0 })).toEqual({ adults: 6, children: 0 });
	});
});

describe('clampParty', () => {
	it('fills adults first, then children into the room left, for 20 and 20', () => {
		expect(clampParty(plain, { adults: 20, children: 20 })).toEqual({ adults: 6, children: 0 });
		const capped: OccupancyLimits = { maxOccupancy: 6, maxAdults: 2, maxChildren: 2 };
		expect(clampParty(capped, { adults: 20, children: 20 })).toEqual({ adults: 2, children: 2 });
	});

	it('keeps at least one adult', () => {
		expect(clampParty(plain, { adults: 0, children: 3 })).toEqual({ adults: 1, children: 3 });
	});

	it('leaves a party inside the limits unchanged', () => {
		expect(clampParty(plain, { adults: 3, children: 2 })).toEqual({ adults: 3, children: 2 });
	});

	it('always returns a party that passes occupancyProblem', () => {
		const limitsList: OccupancyLimits[] = [
			plain,
			{ maxOccupancy: 6, maxAdults: 2, maxChildren: 0 },
			{ maxOccupancy: 3, maxAdults: 1, maxChildren: 2 },
			{ maxOccupancy: 1, maxAdults: null, maxChildren: null }
		];
		const parties = [
			{ adults: 20, children: 20 },
			{ adults: 5, children: 1 },
			{ adults: 0, children: 9 },
			{ adults: 2, children: 2 }
		];
		for (const l of limitsList) {
			for (const p of parties) {
				expect(occupancyProblem(l, clampParty(l, p)), JSON.stringify({ l, p })).toBeNull();
			}
		}
	});
});

describe('widestLimits', () => {
	it('is the default limits for no room types', () => {
		expect(widestLimits([])).toEqual({ maxOccupancy: 6, maxAdults: null, maxChildren: null });
	});

	it('keeps the caps of a single room type', () => {
		expect(widestLimits([{ maxOccupancy: 6, maxAdults: 2, maxChildren: 1 }])).toEqual({
			maxOccupancy: 6,
			maxAdults: 2,
			maxChildren: 1
		});
	});

	it('takes the largest maximum and the widest cap across mixed types', () => {
		expect(
			widestLimits([
				{ maxOccupancy: 4, maxAdults: null, maxChildren: null },
				{ maxOccupancy: 6, maxAdults: 2, maxChildren: 0 }
			])
		).toEqual({ maxOccupancy: 6, maxAdults: 4, maxChildren: 4 });
	});

	it('drops a cap that equals or exceeds the largest maximum', () => {
		expect(widestLimits([{ maxOccupancy: 6, maxAdults: 6, maxChildren: null }])).toEqual({
			maxOccupancy: 6,
			maxAdults: null,
			maxChildren: null
		});
		expect(
			widestLimits([
				{ maxOccupancy: 6, maxAdults: null, maxChildren: null },
				{ maxOccupancy: 6, maxAdults: 2, maxChildren: null }
			])
		).toEqual({ maxOccupancy: 6, maxAdults: null, maxChildren: null });
	});

	it('treats a type with no cap as its own maximum', () => {
		expect(
			widestLimits([
				{ maxOccupancy: 2, maxAdults: null, maxChildren: null },
				{ maxOccupancy: 4, maxAdults: 1, maxChildren: null }
			])
		).toEqual({ maxOccupancy: 4, maxAdults: 2, maxChildren: null });
	});
});

describe('limitText', () => {
	it('describes the total without caps', () => {
		expect(limitText(plain)).toBe('Up to 6 guests per room, adults and children together.');
	});

	it('adds the adult and child caps', () => {
		expect(limitText({ maxOccupancy: 6, maxAdults: 2, maxChildren: null })).toBe(
			'Up to 6 guests per room, adults and children together. At most 2 adults.'
		);
		expect(limitText({ maxOccupancy: 6, maxAdults: null, maxChildren: 1 })).toBe(
			'Up to 6 guests per room, adults and children together. At most 1 child.'
		);
	});

	it('says there are no children when the child cap is 0', () => {
		expect(limitText({ maxOccupancy: 6, maxAdults: 2, maxChildren: 0 })).toBe(
			'Up to 6 guests per room, adults and children together. At most 2 adults. No children.'
		);
	});

	it('uses the singular for a one-guest room', () => {
		expect(limitText({ maxOccupancy: 1, maxAdults: null, maxChildren: null })).toBe(
			'Up to 1 guest per room, adults and children together.'
		);
	});
});
