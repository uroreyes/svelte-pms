/** One guest page's view of the booking session: the room hold, its countdown, and leaving once booked. */
import { goto } from '$app/navigation';
import type { ApiResult } from '$lib/shared/cqrs/contract';
import { appPath } from '$lib/shared/paths';
import type { HeldRooms } from './hold-rooms/contract';
import { holdCart } from './hold-rooms/hold-cart';
import { clearDraft, newHoldId, type CartEntry, type Draft } from './wizard';

export const RENEWED_MESSAGE = 'Your session had expired. Your rooms are held again.';

export function createBookingSession(slug: string) {
	/** When the room hold ends, on this browser's clock; null = nothing held. */
	let deadline = $state<number | null>(null);
	/** The hold had run out and was taken again. */
	let renewed = $state(false);
	/** This session booked: the page must not save the draft again. */
	let booked = $state(false);
	let left = false;

	/** The draft stays cleared, so Back cannot resubmit it. */
	function complete() {
		booked = true;
		clearDraft(slug);
	}

	/** Booked before, e.g. the first response got lost: show that booking. */
	async function alreadyBooked(code: string) {
		complete();
		await goto(appPath(`/book/${slug}/confirmation?code=${encodeURIComponent(code)}&booked=1`), { replaceState: true });
	}

	/**
	 * Hold exactly these rooms (default: the draft's), giving the draft its hold id.
	 * Null when the page has nothing left to do: it was left, or the session had already booked.
	 */
	async function hold(draft: Draft, rooms: CartEntry[] = draft.rooms, checkIn = draft.checkIn, checkOut = draft.checkOut): Promise<ApiResult<HeldRooms> | null> {
		if (!checkIn || !checkOut) return null;
		draft.holdId ||= newHoldId();
		const r = await holdCart(slug, draft.holdId, checkIn, checkOut, rooms);
		if (left) return null;
		if (!r.ok) return r;
		if (r.data.bookedCode) {
			await alreadyBooked(r.data.bookedCode);
			return null;
		}
		deadline = r.data.expiresInSeconds === null ? null : Date.now() + r.data.expiresInSeconds * 1000;
		renewed = r.data.renewed;
		return r;
	}

	return {
		get deadline() {
			return deadline;
		},
		get renewed() {
			return renewed;
		},
		get booked() {
			return booked;
		},
		get left() {
			return left;
		},
		hold,
		complete,
		alreadyBooked,
		/** Forget the countdown (nothing held, or a new hold is on its way). */
		stop() {
			deadline = null;
			renewed = false;
		},
		/** The server says the hold ran out: show the expiry dialog now. */
		expire() {
			deadline = Date.now();
		},
		leave() {
			left = true;
		}
	};
}
