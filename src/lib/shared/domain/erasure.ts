/** Guest data erasure and retention rules (isomorphic, pure). */
import { monthBounds, type IsoDate } from './dates';
import type { ReservationStatus } from './enums';

/** A stay in one of these states is never erased. */
export const LIVE_STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN'] as const satisfies readonly ReservationStatus[];

export const ANONYMISED = { firstName: 'Anonymised', lastName: 'Guest' } as const;

export const isAnonymised = (g: { firstName: string; lastName: string }): boolean =>
	g.firstName === ANONYMISED.firstName && g.lastName === ANONYMISED.lastName;

/** `months` calendar months before `today`; a day the target month lacks becomes its last day. */
export function retentionCutoff(today: IsoDate, months: number): IsoDate {
	const [year, month, day] = today.split('-').map(Number) as [number, number, number];
	const target = new Date(Date.UTC(year, month - 1 - months, 1)).toISOString().slice(0, 7);
	const sameDay = `${target}-${String(day).padStart(2, '0')}`;
	const { to } = monthBounds(target);
	return sameDay < to ? sameDay : to;
}
