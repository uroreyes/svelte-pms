/**
 * Room occupancy limits (pure, isomorphic). A room type caps the total guests per room and may cap
 * adults and children separately. The backend checks and the booking UI use the same rules.
 */
import type { Party } from './pricing';

export const OCCUPANCY_DEFAULTS = { max: 6, included: 4 } as const;

export interface OccupancyLimits {
	maxOccupancy: number;
	maxAdults: number | null;
	maxChildren: number | null;
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** Returns the first rule the party breaks (total, then adults, then children), or null. */
export function occupancyProblem(limits: OccupancyLimits, party: Party): string | null {
	const max = limits.maxOccupancy;
	if (party.adults + party.children > max) {
		return `Guest limit exceeded: up to ${max} ${plural(max, 'guest', 'guests')} per room, adults and children together`;
	}
	if (limits.maxAdults !== null && party.adults > limits.maxAdults) {
		const n = limits.maxAdults;
		return `Adult limit exceeded: up to ${n} ${plural(n, 'adult', 'adults')} per room`;
	}
	if (limits.maxChildren !== null && party.children > limits.maxChildren) {
		const n = limits.maxChildren;
		return n === 0 ? 'No children in this room' : `Child limit exceeded: up to ${n} ${plural(n, 'child', 'children')} per room`;
	}
	return null;
}

/** The highest value each counter may take, given the other counter. Adults never drop below 1. */
export function guestLimits(limits: OccupancyLimits, party: Party): { adults: number; children: number } {
	const max = limits.maxOccupancy;
	return {
		adults: Math.max(1, Math.min(limits.maxAdults ?? max, max - party.children)),
		children: Math.max(0, Math.min(limits.maxChildren ?? max, max - party.adults))
	};
}

/** Brings a party inside the limits: adults first (at least 1), then children into the room left. */
export function clampParty(limits: OccupancyLimits, party: Party): Party {
	const max = limits.maxOccupancy;
	const adults = Math.max(1, Math.min(party.adults, limits.maxAdults ?? max, max));
	const children = Math.max(0, Math.min(party.children, limits.maxChildren ?? max, max - adults));
	return { adults, children };
}

/** The loosest limits that still fit every given room type (used for a hotel-wide guest picker). */
export function widestLimits(types: readonly OccupancyLimits[]): OccupancyLimits {
	if (types.length === 0) return { maxOccupancy: OCCUPANCY_DEFAULTS.max, maxAdults: null, maxChildren: null };
	const maxOccupancy = Math.max(...types.map((t) => t.maxOccupancy));
	const widestAdults = Math.max(...types.map((t) => t.maxAdults ?? t.maxOccupancy));
	const widestChildren = Math.max(...types.map((t) => t.maxChildren ?? t.maxOccupancy));
	return {
		maxOccupancy,
		maxAdults: widestAdults >= maxOccupancy ? null : widestAdults,
		maxChildren: widestChildren >= maxOccupancy ? null : widestChildren
	};
}

/** Guest-facing summary of the limits, e.g. "Up to 6 guests per room, adults and children together. At most 2 adults." */
export function limitText(limits: OccupancyLimits): string {
	const max = limits.maxOccupancy;
	let text = `Up to ${max} ${plural(max, 'guest', 'guests')} per room, adults and children together.`;
	if (limits.maxAdults !== null) {
		const n = limits.maxAdults;
		text += ` At most ${n} ${plural(n, 'adult', 'adults')}.`;
	}
	if (limits.maxChildren !== null) {
		const n = limits.maxChildren;
		text += n === 0 ? ' No children.' : ` At most ${n} ${plural(n, 'child', 'children')}.`;
	}
	return text;
}
