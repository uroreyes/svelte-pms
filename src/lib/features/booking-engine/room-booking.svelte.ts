/** Booking on the hotel and room pages: prices, cart, room hold, and the "Book now" dialogs. Call while a component initialises. */
import { onMount, tick } from 'svelte';
import { goto } from '$app/navigation';
import { ask } from '$lib/shared/cqrs/client';
import type { ApiError } from '$lib/shared/cqrs/contract';
import { addDays } from '$lib/shared/domain/dates';
import { clampParty, occupancyProblem, widestLimits } from '$lib/shared/domain/occupancy';
import { appPath } from '$lib/shared/paths';
import type { HotelView } from './get-hotel/contract';
import { SearchAvailability, type AvailabilityOffer, type AvailabilityView } from './search-availability/contract';
import { createBookingSession, RENEWED_MESSAGE } from './session.svelte';
import { loadDraft, resolveCart, saveDraft, stepPath } from './wizard';

/** What the stay bar shows. */
export interface Stay {
	checkIn: string;
	checkOut: string;
	adults: number;
	children: number;
	rooms: number;
}

export type RoomBooking = ReturnType<typeof createRoomBooking>;

export function createRoomBooking({
	slug,
	today,
	roomTypes,
	loggedIn,
	reveal
}: {
	slug: string;
	/** Hotel's business date. */
	today: string;
	roomTypes: HotelView['roomTypes'];
	loggedIn: () => boolean;
	/** Bring the rooms or rates into view; `focus` after the guest asked for new prices. */
	reveal: (focus: boolean) => void;
}) {
	const draft = $state(loadDraft(slug));
	if (!draft.checkIn || !draft.checkOut || draft.checkIn < today || draft.checkOut <= draft.checkIn) {
		draft.checkIn = today;
		draft.checkOut = addDays(today, 1);
		draft.datesPicked = false;
		// Never hold dates the guest did not pick.
		draft.rooms = [];
	}
	/** The loosest per-room limits of the hotel; the picked room may be stricter. */
	const limits = widestLimits(roomTypes);
	// A restored party no room could take.
	if (occupancyProblem(limits, draft)) {
		Object.assign(draft, clampParty(limits, draft));
		draft.notice = 'Guest numbers were lowered to what our rooms allow.';
	}
	const session = createBookingSession(slug);
	$effect(() => {
		if (!session.booked) saveDraft(slug, draft);
	});

	/** What the stay bar shows; copied to the draft by "Check availability". */
	const stay = $state<Stay>({ checkIn: draft.checkIn, checkOut: draft.checkOut, adults: draft.adults, children: draft.children, rooms: draft.roomCount });

	let view = $state<AvailabilityView | null>(null);
	/** Cart: one offer per room, mirrored into `draft.rooms`. */
	let cart = $state<AvailabilityOffer[]>([]);
	let notice = $state('');
	let error = $state<ApiError | null>(null);
	/** A search or hold is running: one at a time. */
	let busy = $state(true);
	/** The rate being booked in the modal, and the stay picked there. */
	let picking = $state<AvailabilityOffer | null>(null);
	let pickIn = $state<string | null>(null);
	let pickOut = $state<string | null>(null);
	let adults = $state(2);
	let children = $state(0);
	let rooms = $state(1);
	let pickProblem = $state('');
	let pickError = $state<ApiError | null>(null);
	/** Bumped to remount the calendar, so it refetches. */
	let calendarVersion = $state(0);
	let dialog = $state<HTMLDialogElement>();
	/** The rate a logged-out guest tried to book. */
	let loginFor = $state<AvailabilityOffer | null>(null);

	onMount(() => {
		void resync();
		return session.leave;
	});

	async function afterLogin() {
		// Read before clearing: the template's copy follows `loginFor`.
		const wanted = loginFor;
		loginFor = null;
		if (wanted) await openPicker(wanted);
	}

	function setCart(offers: AvailabilityOffer[]) {
		cart = offers;
		draft.rooms = offers.map((o) => ({ roomTypeId: o.roomTypeId, ratePlanId: o.ratePlanId }));
	}

	const otherDates = (message: string) => `${message.replace(/\.$/, '')}. Choose other dates or another room.`;
	const droppedNotice = (n: number) => (n > 0 ? `${n} room(s) do not fit these dates or guest numbers and were removed.` : '');

	/** Prices for the current stay (tonight until the guest picks dates). Returns the rooms dropped, null on failure. */
	async function search(): Promise<number | null> {
		const { checkIn, checkOut, adults, children, holdId } = draft;
		if (!checkIn || !checkOut) return null;
		const r = await ask(SearchAvailability, { property: slug, checkIn, checkOut, adults, children, holdId: holdId || undefined });
		if (session.left) return null;
		if (!r.ok) {
			error = r.error;
			return null;
		}
		const { kept, dropped } = resolveCart(draft.rooms, r.data.offers);
		setCart(kept);
		view = r.data;
		return dropped;
	}

	async function hold(rooms = draft.rooms, checkIn = draft.checkIn, checkOut = draft.checkOut) {
		const r = await session.hold(draft, rooms, checkIn, checkOut);
		if (r?.ok) notice = session.renewed ? RENEWED_MESSAGE : '';
		return r;
	}

	/** Refresh prices, then hold what is still available. A second round covers a room taken in between. */
	async function resync() {
		busy = true;
		error = null;
		notice = '';
		let dropped = 0;
		let held = false;
		let problem = '';
		for (let round = 0; round < 2 && !held; round++) {
			const lost = await search();
			if (session.left) return;
			if (lost === null) break;
			dropped += lost;
			if (!draft.holdId) break;
			const r = await hold();
			if (!r) return;
			held = r.ok;
			if (r.ok) break;
			if (r.error.code !== 'CONFLICT') {
				error = r.error;
				break;
			}
			problem = r.error.message;
		}
		// Closes the expiry dialog so the message can be read; checkout holds the cart again.
		if (!held) session.stop();
		if (dropped) notice = `${droppedNotice(dropped)} Choose other dates or another room.`;
		else if (draft.notice) notice = draft.notice;
		else if (!held && problem) notice = otherDates(problem);
		draft.notice = '';
		busy = false;
		await showMessages();
	}

	function applyStay() {
		const { rooms: roomCount, ...wanted } = stay;
		Object.assign(draft, wanted, { roomCount, datesPicked: true });
	}

	/** Hotel page: search on the results page, which prices the rooms and moves the cart when it opens. */
	async function toResults() {
		if (busy) return;
		applyStay();
		saveDraft(slug, draft);
		await goto(appPath(stepPath(slug, 'rooms')));
	}

	/** Results page: price the rooms for the stay bar, and move the cart (and its hold) to the new stay. */
	async function checkStay() {
		if (busy) return;
		applyStay();
		await resync();
		if (session.left) return;
		// The search failed: keep the draft in line with the prices still on screen.
		if (view && (view.checkIn !== draft.checkIn || view.checkOut !== draft.checkOut || view.party.adults !== draft.adults || view.party.children !== draft.children)) {
			Object.assign(draft, { checkIn: view.checkIn, checkOut: view.checkOut, ...view.party });
		}
		reveal(true);
	}

	/** Messages sit with the rooms or rates, which may be off screen. */
	async function showMessages() {
		if (!notice && !error) return;
		await tick();
		reveal(false);
	}

	/** Release the room first, then take it out of the cart. Returns why it failed; the cart is then unchanged. */
	async function removeRoom(index: number): Promise<ApiError | null> {
		const next = cart.filter((_, i) => i !== index);
		if (!draft.holdId) {
			setCart(next);
			return null;
		}
		busy = true;
		error = null;
		const r = await hold(next);
		if (!r) return null;
		if (!r.ok && r.error.code !== 'CONFLICT') {
			busy = false;
			return r.error;
		}
		setCart(next);
		// The hold had run out and another room is gone too: check the whole cart again.
		if (!r.ok) await resync();
		else {
			busy = false;
			await showMessages();
		}
		return null;
	}

	async function openPicker(offer: AvailabilityOffer) {
		if (!loggedIn()) {
			loginFor = offer;
			return;
		}
		picking = offer;
		// Start from the stay the guest chose or already has rooms for; otherwise they pick.
		[pickIn, pickOut] = cart.length || draft.datesPicked ? [draft.checkIn, draft.checkOut] : [null, null];
		[adults, children, rooms] = [draft.adults, draft.children, Math.min(stay.rooms, 5 - cart.length)];
		pickProblem = '';
		pickError = null;
		await tick();
		dialog?.showModal();
	}

	/** One stay per booking: adding a room re-checks the others against the same dates. */
	async function addRoom(e: SubmitEvent) {
		e.preventDefault();
		const wanted = picking;
		// Fixed now: the pickers stay usable while waiting.
		const [checkIn, checkOut, count] = [pickIn, pickOut, rooms];
		const party = { adults, children };
		if (!wanted || !checkIn || !checkOut || busy) return;
		busy = true;
		pickProblem = '';
		pickError = null;
		try {
			const r = await ask(SearchAvailability, { property: slug, checkIn, checkOut, ...party, holdId: draft.holdId || undefined });
			if (session.left || picking !== wanted) return; // closed while waiting
			if (!r.ok) {
				pickError = r.error;
				return;
			}
			const offer = r.data.offers.find((o) => o.key === wanted.key);
			const { kept, dropped } = resolveCart(draft.rooms, r.data.offers);
			const free = offer?.bookable ? Math.min(offer.maxRooms - kept.filter((k) => k.roomTypeId === offer.roomTypeId).length, 5 - kept.length) : 0;
			if (!offer || free < count) {
				pickProblem = offer?.message ?? (free > 0 ? `Only ${free} more of this room can be added for these dates.` : 'No more of this room is available for these dates.');
				return;
			}
			const next = [...kept, ...Array.from({ length: count }, () => offer)];
			const h = await hold(next, checkIn, checkOut);
			if (!h) return;
			// Closed while holding: put the hold back to the cart as it was.
			if (picking !== wanted) return await resync();
			if (!h.ok) {
				if (h.error.code === 'CONFLICT') {
					pickProblem = otherDates(h.error.message);
					[pickIn, pickOut] = [null, null];
					calendarVersion++;
				} else {
					pickError = h.error;
				}
				return;
			}
			Object.assign(draft, { checkIn, checkOut, ...party, datesPicked: true });
			Object.assign(stay, { checkIn, checkOut, ...party });
			view = r.data;
			error = null;
			if (dropped) notice = droppedNotice(dropped);
			setCart(next);
			dialog?.close();
		} finally {
			busy = false;
		}
	}

	async function toCheckout() {
		saveDraft(slug, draft);
		await goto(appPath(stepPath(slug, 'checkout')));
	}

	return {
		slug,
		session,
		draft,
		stay,
		limits,
		get view() {
			return view;
		},
		get cart() {
			return cart;
		},
		get notice() {
			return notice;
		},
		get error() {
			return error;
		},
		get busy() {
			return busy;
		},
		get pickProblem() {
			return pickProblem;
		},
		get pickError() {
			return pickError;
		},
		get calendarVersion() {
			return calendarVersion;
		},
		get picking() {
			return picking;
		},
		set picking(value) {
			picking = value;
		},
		get pickIn() {
			return pickIn;
		},
		set pickIn(value) {
			pickIn = value;
		},
		get pickOut() {
			return pickOut;
		},
		set pickOut(value) {
			pickOut = value;
		},
		get adults() {
			return adults;
		},
		set adults(value) {
			adults = value;
		},
		get children() {
			return children;
		},
		set children(value) {
			children = value;
		},
		get rooms() {
			return rooms;
		},
		set rooms(value) {
			rooms = value;
		},
		get dialog() {
			return dialog;
		},
		set dialog(value) {
			dialog = value;
		},
		get loginFor() {
			return loginFor;
		},
		set loginFor(value) {
			loginFor = value;
		},
		resync,
		toResults,
		checkStay,
		removeRoom,
		openPicker,
		addRoom,
		afterLogin,
		toCheckout
	};
}
