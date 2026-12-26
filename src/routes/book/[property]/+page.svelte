<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { ask } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { addDays, formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import BookingCalendar from '$lib/features/booking-engine/get-calendar/BookingCalendar.svelte';
	import { SearchAvailability, type AvailabilityOffer, type AvailabilityView } from '$lib/features/booking-engine/search-availability/contract';
	import { createBookingSession, RENEWED_MESSAGE } from '$lib/features/booking-engine/session.svelte';
	import GuestPicker from '$lib/features/booking-engine/ui/GuestPicker.svelte';
	import LoginDialog from '$lib/features/booking-engine/ui/LoginDialog.svelte';
	import HoldTimer from '$lib/features/booking-engine/ui/HoldTimer.svelte';
	import PhotoGallery from '$lib/features/booking-engine/ui/PhotoGallery.svelte';
	import { cartTotal, fromNightCents, loadDraft, resolveCart, saveDraft, stepPath } from '$lib/features/booking-engine/wizard';

	let { data } = $props();
	const hotel = $derived(data.hotel);
	const property = $derived(hotel.property);

	// svelte-ignore state_referenced_locally
	let draft = $state(loadDraft(data.slug));
	// svelte-ignore state_referenced_locally
	if (!draft.checkIn || !draft.checkOut || draft.checkIn < data.hotel.today || draft.checkOut <= draft.checkIn) {
		draft.checkIn = data.hotel.today;
		draft.checkOut = addDays(data.hotel.today, 1);
		// Never hold dates the guest did not pick.
		draft.rooms = [];
	}
	// svelte-ignore state_referenced_locally
	const session = createBookingSession(data.slug);
	$effect(() => {
		if (!session.booked) saveDraft(data.slug, draft);
	});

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
	let roomsSection = $state<HTMLElement>();
	let bottomBarHeight = $state(0);
	// The layout pads the page by this much, so the fixed booking bar never covers the footer.
	$effect(() => {
		const root = document.documentElement.style;
		root.setProperty('--bottom-bar', `${view && cart.length ? bottomBarHeight : 0}px`);
		return () => root.removeProperty('--bottom-bar');
	});

	const band = 'grid gap-4 border-t border-slate-200 py-8 md:grid-cols-[14rem_minmax(0,1fr)]';
	const money = (c: number) => formatMoney(c, property.currency);
	const inCart = (roomTypeId: string) => cart.filter((c) => c.roomTypeId === roomTypeId).length;
	const fromCents = $derived(view ? fromNightCents(view.offers) : null);
	const policies = $derived(
		[
			['Check-in', property.checkInTime],
			['Check-out', property.checkOutTime],
			['Children', property.childPolicy],
			['Extra beds', property.extraBedPolicy],
			['Pets', property.petPolicy]
		].filter(([, text]) => text)
	);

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
	const droppedNotice = (n: number) => (n > 0 ? `${n} room(s) are not available for these dates and were removed.` : '');

	/** Prices for the current stay (tonight until the guest picks dates). Returns the rooms dropped, null on failure. */
	async function search(): Promise<number | null> {
		const { checkIn, checkOut, adults, children, holdId } = draft;
		if (!checkIn || !checkOut) return null;
		const r = await ask(SearchAvailability, { property: data.slug, checkIn, checkOut, adults, children, holdId: holdId || undefined });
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
		if (dropped) notice = `${droppedNotice(dropped)} Choose other dates or another room with Book now.`;
		else if (draft.notice) notice = draft.notice;
		else if (!held && problem) notice = otherDates(problem);
		draft.notice = '';
		busy = false;
		await showMessages();
	}

	/** Messages sit above the rooms, which may be off screen. */
	async function showMessages() {
		if (!notice && !error) return;
		await tick();
		roomsSection?.scrollIntoView();
	}

	async function removeRoom(index: number) {
		setCart(cart.filter((_, i) => i !== index));
		if (!draft.holdId) return;
		busy = true;
		error = null;
		const r = await hold();
		if (!r) return;
		if (!r.ok && r.error.code === 'CONFLICT') return resync();
		if (!r.ok) error = r.error;
		busy = false;
		await showMessages();
	}

	async function openPicker(offer: AvailabilityOffer) {
		if (!data.account) {
			loginFor = offer;
			return;
		}
		picking = offer;
		// With rooms in the cart, start from their stay; otherwise the guest picks.
		[pickIn, pickOut] = cart.length ? [draft.checkIn, draft.checkOut] : [null, null];
		[adults, children, rooms] = [draft.adults, draft.children, 1];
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
			const r = await ask(SearchAvailability, { property: data.slug, checkIn, checkOut, ...party, holdId: draft.holdId || undefined });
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
			Object.assign(draft, { checkIn, checkOut, ...party });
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
		saveDraft(data.slug, draft);
		await goto(appPath(stepPath(data.slug, 'checkout')));
	}
</script>

<svelte:head><title>{property.name} · Book your stay</title></svelte:head>

<main class="mx-auto max-w-5xl px-4 pb-16 sm:px-8">
	<header class="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 py-8">
		<div class="min-w-0">
			<h1 class="text-4xl leading-tight text-balance sm:text-5xl">{property.name}</h1>
			{#if property.address}<p class="mt-2 text-slate-600">{property.address}</p>{/if}
		</div>
		{#if fromCents !== null}
			<div class="flex items-center gap-4">
				<p class="text-sm text-slate-600">From <span class="text-2xl font-semibold text-slate-900">{money(fromCents)}</span> a night</p>
				<a class="btn-primary" href="#rooms">See rooms</a>
			</div>
		{/if}
	</header>

	<PhotoGallery slug={data.slug} photos={hotel.photos} name={property.name} variant="hotel" />

	{#if property.description}
		<p class="max-w-3xl py-10 font-['Newsreader_Variable',Georgia,serif] text-2xl leading-snug whitespace-pre-line">{property.description}</p>
	{/if}

	<section id="rooms" bind:this={roomsSection} aria-labelledby="rooms-title" class="scroll-mt-4 border-t border-slate-900 pt-6">
		<div class="space-y-2 pb-2">
			<h2 id="rooms-title" class="text-3xl">Rooms</h2>
			{#if view}<p class="text-sm text-slate-600">Prices for {formatDate(view.checkIn)} → {formatDate(view.checkOut)} · {view.nights} night{view.nights > 1 ? 's' : ''}, including taxes. Choose your dates with Book now.</p>{/if}
			<ErrorNote {error} />
			{#if busy && !view}<p role="status" class="text-sm text-slate-500">Checking availability…</p>{/if}
			{#if notice}<p role="status" class="border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900">{notice}</p>{/if}
			{#if view && view.offers.every((o) => !o.bookable)}
				<p role="status" class="text-sm text-rose-700">No room can be booked for these dates. Choose other dates with Book now.</p>
			{/if}
		</div>

		<div class="divide-y divide-slate-200">
			{#each hotel.roomTypes as room (room.id)}
				{@const offers = view?.offers.filter((o) => o.roomTypeId === room.id) ?? []}
				{@const fewLeft = offers[0]?.fewLeft}
				<article class="grid items-start gap-5 py-8 {room.photos.length ? 'md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:gap-8' : ''}">
					<PhotoGallery slug={data.slug} photos={room.photos} name={room.name} variant="room" />
					<div class="min-w-0">
						<h3 class="text-2xl">{room.name}</h3>
						<p class="mt-1 text-sm text-slate-600">
							{[room.sizeSqm ? `${room.sizeSqm} m²` : '', room.bedType, `Sleeps ${room.maxOccupancy}`].filter(Boolean).join(' · ')}{#if fewLeft}{' · '}<span class="font-semibold text-amber-800">only {fewLeft} left</span>{/if}
						</p>
						{#if room.description}<p class="mt-3 whitespace-pre-line">{room.description}</p>{/if}
						{#if room.amenities.length}<p class="mt-2 text-sm text-slate-600">{room.amenities.join(' · ')}</p>{/if}

						{#if offers.length}
							<ul class="mt-4 divide-y divide-slate-200 border-t border-slate-200">
								{#each offers as o (o.key)}
									<li class="flex flex-wrap items-center justify-between gap-3 py-4">
										<div class="min-w-0 text-sm">
											<div class="text-base font-semibold">{o.plan.name}</div>
											{#if o.plan.breakfastIncluded}<p class="text-emerald-800">Breakfast included</p>{/if}
											{#if !o.plan.refundable}<p class="text-amber-800">Non-refundable</p>{:else if o.plan.freeCancellationDays != null}<p class="text-slate-600">Free cancellation until {o.plan.freeCancellationDays} day(s) before</p>{/if}
											{#if o.message}<p class="text-rose-700">{o.message}</p>{/if}
											<details class="text-slate-500">
												<summary class="cursor-pointer py-1 underline decoration-slate-300 underline-offset-4">Price details</summary>
												<ul>{#each o.quote.nights as n (n.date)}<li>{formatDate(n.date)}: {money(n.rateCents)}</li>{/each}</ul>
												{#each o.quote.taxes as t (t.name)}<p>{t.name}: {money(t.amountCents)}</p>{/each}
											</details>
										</div>
										<div class="ml-auto flex items-center gap-4">
											<div class="text-xl font-semibold tabular-nums">{money(o.quote.totalCents)}</div>
											<button type="button" class="btn-primary" aria-label="Book now: {o.name}, {o.plan.name}" disabled={cart.length >= 5} onclick={() => openPicker(o)}>Book now</button>
										</div>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				</article>
			{/each}
		</div>
		{#if view?.property.taxNotes.length}<p class="pb-8 text-xs text-slate-500">Taxes: {view.property.taxNotes.join(' · ')}</p>{/if}
	</section>

	{#if property.facilities.length}
		<section class="{band}">
			<h2 class="text-2xl">Facilities</h2>
			<ul class="grid gap-x-8 gap-y-2 sm:grid-cols-2">{#each property.facilities as f, i (i)}<li>{f}</li>{/each}</ul>
		</section>
	{/if}

	{#if policies.length}
		<section class="{band}">
			<h2 class="text-2xl">Policies</h2>
			<dl class="space-y-3">
				{#each policies as [title, text] (title)}
					<div class="grid gap-1 sm:grid-cols-[9rem_minmax(0,1fr)]">
						<dt class="font-semibold">{title}</dt>
						<dd class="whitespace-pre-line">{text}</dd>
					</div>
				{/each}
			</dl>
		</section>
	{/if}

	{#if property.address}
		<section class="{band}">
			<h2 class="text-2xl">Location</h2>
			<p class="whitespace-pre-line">{property.address}</p>
		</section>
	{/if}
</main>

{#if loginFor}
	<LoginDialog
		slug={data.slug}
		hotelName={property.name}
		mailEnabled={data.mailEnabled}
		onclose={() => (loginFor = null)}
		onlogin={afterLogin}
	/>
{/if}

{#if picking}
	<dialog bind:this={dialog} onclose={() => (picking = null)} aria-labelledby="pick-title" class="m-auto max-h-[calc(100dvh-1rem)] w-[min(40rem,calc(100vw-1rem))] overflow-y-auto rounded-lg p-3 shadow-xl backdrop:bg-slate-900/50 sm:p-4">
		<form onsubmit={addRoom} class="space-y-2">
			<div class="flex items-start justify-between gap-3">
				<h2 id="pick-title" class="text-lg leading-tight font-semibold">{picking.name} <span class="block text-sm font-normal text-slate-600">{picking.plan.name}</span></h2>
				<button type="button" class="btn-secondary h-8 w-8 shrink-0 justify-center p-0" aria-label="Close" onclick={() => dialog?.close()}>✕</button>
			</div>
			<GuestPicker bind:rooms bind:adults bind:children maxRooms={5 - cart.length} />
			{#key calendarVersion}
				<BookingCalendar slug={data.slug} roomTypeId={picking.roomTypeId} holdId={draft.holdId || undefined} bind:checkIn={pickIn} bind:checkOut={pickOut} />
			{/key}
			{#if cart.length}<p class="text-xs text-slate-500">All rooms in one booking share these dates and guest numbers.</p>{/if}
			<ErrorNote error={pickError} />
			{#if pickProblem}<p role="alert" class="text-sm text-rose-700">{pickProblem}</p>{/if}
			<button class="btn-primary w-full" disabled={!pickIn || !pickOut || busy}>Add {rooms > 1 ? `${rooms} rooms` : 'room'}</button>
		</form>
	</dialog>
{/if}

{#if view && cart.length}
	<section aria-label="Your booking" bind:offsetHeight={bottomBarHeight} class="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white shadow-lg">
		<div class="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-8">
			<ul class="max-h-32 min-w-0 flex-1 basis-72 overflow-y-auto text-sm">
				{#each cart as o, i (i)}
					<li class="flex items-center justify-between gap-3 sm:justify-start">
						<span class="min-w-0 truncate">{o.name} · {o.plan.name}</span>
						<button type="button" class="grid h-8 w-8 shrink-0 place-items-center rounded-full text-slate-500 enabled:hover:text-rose-700 disabled:cursor-not-allowed disabled:text-slate-300" title="Remove" aria-label="Remove room {i + 1}: {o.name}, {o.plan.name}" disabled={busy} onclick={() => removeRoom(i)}><svg aria-hidden="true" class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></svg></button>
					</li>
				{/each}
			</ul>
			<div class="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
				<HoldTimer deadline={session.deadline} onrefresh={() => (busy ? undefined : resync())} />
				<p class="text-right" aria-live="polite">
					<span class="block text-xs text-slate-600">{cart.length} room{cart.length > 1 ? 's' : ''}, incl. taxes</span>
					<span class="text-lg font-semibold">{money(cartTotal(cart))}</span>
				</p>
				<button type="button" class="btn-primary" disabled={busy} onclick={toCheckout}>Continue</button>
			</div>
		</div>
	</section>
{/if}
