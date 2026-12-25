import { describe, expect, it } from 'vitest';
import { type StayNight, pickDate } from './stay-range';

const open = (minLos: number | null = null): StayNight => ({ open: true, minLos });
const closed: StayNight = { open: false, minLos: null };

const NIGHTS = new Map<string, StayNight>([
	['2030-05-01', open()],
	['2030-05-02', open()],
	['2030-05-03', closed],
	['2030-05-04', open()],
	['2030-05-05', open()],
	['2030-05-06', open()],
	['2030-05-07', open(3)],
	['2030-05-08', open()],
	['2030-05-09', open()],
	['2030-05-10', open()]
]);

const EMPTY = { checkIn: null, checkOut: null };

describe('pickDate', () => {
	it('open night with empty selection becomes check-in; closed or unknown date is rejected', () => {
		expect(pickDate(NIGHTS, EMPTY, '2030-05-01')).toEqual({ checkIn: '2030-05-01', checkOut: null });
		expect(pickDate(NIGHTS, EMPTY, '2030-05-03')).toBeNull();
		expect(pickDate(NIGHTS, EMPTY, '2030-06-01')).toBeNull();
	});

	it('closed night right after the stay is a valid check-out; unknown date right after the stay likewise', () => {
		expect(pickDate(NIGHTS, { checkIn: '2030-05-01', checkOut: null }, '2030-05-03')).toEqual({ checkIn: '2030-05-01', checkOut: '2030-05-03' });
		expect(pickDate(NIGHTS, { checkIn: '2030-05-04', checkOut: null }, '2030-05-11')).toEqual({ checkIn: '2030-05-04', checkOut: '2030-05-11' });
	});

	it('check-out past a closed night is not a check-out; the closed night restarts nothing and the open date becomes check-in', () => {
		expect(pickDate(NIGHTS, { checkIn: '2030-05-01', checkOut: null }, '2030-05-04')).toEqual({ checkIn: '2030-05-04', checkOut: null });
		expect(pickDate(NIGHTS, { checkIn: '2030-05-01', checkOut: null }, '2030-06-01')).toBeNull();
	});

	it('check-out shorter than the arrival minLos is rejected; exactly minLos is accepted', () => {
		expect(pickDate(NIGHTS, { checkIn: '2030-05-07', checkOut: null }, '2030-05-08')).toBeNull();
		expect(pickDate(NIGHTS, { checkIn: '2030-05-07', checkOut: null }, '2030-05-09')).toBeNull();
		expect(pickDate(NIGHTS, { checkIn: '2030-05-07', checkOut: null }, '2030-05-10')).toEqual({ checkIn: '2030-05-07', checkOut: '2030-05-10' });
	});

	it('date before check-in becomes the new check-in when open; closed date before check-in is rejected', () => {
		expect(pickDate(NIGHTS, { checkIn: '2030-05-05', checkOut: null }, '2030-05-02')).toEqual({ checkIn: '2030-05-02', checkOut: null });
		expect(pickDate(NIGHTS, { checkIn: '2030-05-05', checkOut: null }, '2030-05-03')).toBeNull();
	});

	it('clicking check-in again clears; with both dates set an open date starts over', () => {
		expect(pickDate(NIGHTS, { checkIn: '2030-05-01', checkOut: null }, '2030-05-01')).toEqual(EMPTY);
		expect(pickDate(NIGHTS, { checkIn: '2030-05-01', checkOut: '2030-05-02' }, '2030-05-04')).toEqual({ checkIn: '2030-05-04', checkOut: null });
	});
});
