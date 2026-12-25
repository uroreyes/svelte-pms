import { diffDays, type IsoDate, nightsOf } from './dates';

export interface StayNight {
	open: boolean;
	minLos: number | null;
}

export interface StaySelection {
	checkIn: IsoDate | null;
	checkOut: IsoDate | null;
}

/**
 * Selection after clicking `date` on the booking calendar.
 * Returns null when the date cannot be picked (UI disables it).
 */
export function pickDate(nights: ReadonlyMap<IsoDate, StayNight>, sel: StaySelection, date: IsoDate): StaySelection | null {
	const { checkIn, checkOut } = sel;
	if (checkIn !== null && checkOut === null) {
		if (date === checkIn) return { checkIn: null, checkOut: null };
		if (date > checkIn && nightsOf(checkIn, date).every((night) => nights.get(night)?.open === true)) {
			const minLos = nights.get(checkIn)?.minLos ?? 1;
			return diffDays(checkIn, date) >= minLos ? { checkIn, checkOut: date } : null;
		}
	}
	return nights.get(date)?.open === true ? { checkIn: date, checkOut: null } : null;
}
