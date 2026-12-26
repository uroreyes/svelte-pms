import { beforeEach, describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { createBookingSession } from './session.svelte';
import { holdCart } from './hold-rooms/hold-cart';
import { emptyDraft, loadDraft, saveDraft, type Draft } from './wizard';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('./hold-rooms/hold-cart', () => ({ holdCart: vi.fn() }));

const NOW = 1_000_000;
const draft = (): Draft => ({ ...emptyDraft(), checkIn: '2030-01-01', checkOut: '2030-01-02', rooms: [{ roomTypeId: 'a', ratePlanId: null }] });
const answer = (data: { expiresInSeconds?: number | null; renewed?: boolean; bookedCode?: string | null } = {}) =>
	vi.mocked(holdCart).mockResolvedValue({ ok: true, data: { expiresInSeconds: 600, renewed: false, bookedCode: null, ...data } });

describe('booking session', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.spyOn(Date, 'now').mockReturnValue(NOW);
	});

	it('gives the draft a hold id once and starts the countdown', async () => {
		answer({ renewed: true });
		const s = createBookingSession('h');
		const d = draft();
		await s.hold(d);
		const first = d.holdId;
		await s.hold(d);
		expect(first).not.toBe('');
		expect(d.holdId).toBe(first);
		expect(holdCart).toHaveBeenLastCalledWith('h', first, '2030-01-01', '2030-01-02', d.rooms);
		expect([s.deadline, s.renewed]).toEqual([NOW + 600_000, true]);
	});

	it('holds another stay than the draft has when asked to', async () => {
		answer();
		const d = draft();
		await createBookingSession('h').hold(d, [], '2030-02-01', '2030-02-02');
		expect(holdCart).toHaveBeenCalledWith('h', d.holdId, '2030-02-01', '2030-02-02', []);
	});

	it('has no countdown when nothing is held', async () => {
		answer({ expiresInSeconds: null });
		const s = createBookingSession('h');
		await s.hold(draft());
		expect(s.deadline).toBeNull();
	});

	it('leaves for the confirmation when this session already booked', async () => {
		answer({ bookedCode: 'AB 1' });
		saveDraft('h', draft());
		const s = createBookingSession('h');
		expect(await s.hold(draft())).toBeNull();
		expect(s.booked).toBe(true);
		expect(loadDraft('h')).toEqual(emptyDraft());
		expect(goto).toHaveBeenCalledWith(expect.stringContaining('/book/h/confirmation?code=AB%201&booked=1'), { replaceState: true });
	});

	it('does nothing once the page was left', async () => {
		answer({ bookedCode: 'X' });
		const s = createBookingSession('h');
		s.leave();
		expect(await s.hold(draft())).toBeNull();
		expect(goto).not.toHaveBeenCalled();
		expect(s.booked).toBe(false);
	});

	it('returns a refusal and keeps the running countdown', async () => {
		answer();
		const s = createBookingSession('h');
		await s.hold(draft());
		const error = { code: 'CONFLICT' as const, message: 'Sold out' };
		vi.mocked(holdCart).mockResolvedValue({ ok: false, error });
		expect(await s.hold(draft())).toEqual({ ok: false, error });
		expect(s.deadline).toBe(NOW + 600_000);
		s.expire();
		expect(s.deadline).toBe(NOW);
		s.stop();
		expect([s.deadline, s.renewed]).toEqual([null, false]);
	});
});
