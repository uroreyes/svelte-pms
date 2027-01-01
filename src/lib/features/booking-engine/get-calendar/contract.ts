import { z } from 'zod';
import { query } from '$lib/shared/cqrs/contract';
import { id, isoDate, qsInt } from '$lib/shared/cqrs/schemas';

/** Two longest consecutive months. */
export const CALENDAR_DAYS = 62;
export const CALENDAR_MAX_AHEAD_DAYS = 730;

export interface CalendarDay {
	date: string;
	open: boolean;
	/** Nightly rate (the lowest, unless one rate plan was asked for) before exclusive taxes; null when not open. */
	fromCents: number | null;
	minLos: number | null;
}

export interface CalendarView {
	today: string;
	currency: string;
	days: CalendarDay[];
}

export const GetBookingCalendar = query<CalendarView>()({
	name: 'bookingEngine.calendar',
	path: '/api/public/calendar',
	permission: 'public',
	input: z.object({
		property: z.string().regex(/^[a-z0-9-]{1,60}$/),
		from: isoDate.optional(),
		/** Limits the calendar to one room type. */
		roomTypeId: id.optional(),
		/** Limits the calendar to one rate plan: its prices, closed days and minimum stay. */
		ratePlanId: id.optional(),
		/** Party per room. Default: two adults, or one in a single. */
		adults: qsInt(1, 20).optional(),
		children: qsInt(0, 20).default(0),
		/** The guest's own hold: their rooms do not close days for them. */
		holdId: id.optional()
	})
});
