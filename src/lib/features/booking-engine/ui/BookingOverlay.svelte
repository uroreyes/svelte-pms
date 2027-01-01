<!-- Everything that lies over the hotel and room pages while booking: login, dates dialog and the cart bar. -->
<script lang="ts">
	import { tick } from 'svelte';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { formatMoney } from '$lib/shared/domain/money';
	import { clampParty, occupancyProblem } from '$lib/shared/domain/occupancy';
	import { extrasText } from '$lib/shared/domain/price-lines';
	import { extraCharge } from '$lib/shared/domain/pricing';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import BookingCalendar from '../get-calendar/BookingCalendar.svelte';
	import type { RoomBooking } from '../room-booking.svelte';
	import { cartTotal } from '../wizard';
	import GuestPicker from './GuestPicker.svelte';
	import HoldTimer from './HoldTimer.svelte';
	import LoginDialog from './LoginDialog.svelte';
	import PickTotal from './PickTotal.svelte';
	import RemoveRoomDialog from './RemoveRoomDialog.svelte';

	let { booking, hotelName, currency, mailEnabled }: { booking: RoomBooking; hotelName: string; currency: string; mailEnabled: boolean } = $props();

	const money = (c: number) => formatMoney(c, currency);
	let bottomBarHeight = $state(0);

	/** Party per room in the dates dialog, checked against the room being booked. */
	const party = $derived({ adults: booking.adults, children: booking.children });
	const partyProblem = $derived(booking.picking && occupancyProblem(booking.picking, party));
	const extras = $derived(booking.picking ? extrasText(extraCharge(booking.picking.plan, party), money) : '');
	/** The price box already says why the picked dates cannot be booked. */
	let unavailable = $state(false);
	const perRoom = $derived(booking.rooms > 1 ? ' per room' : '');

	/** Room the guest is asked to confirm removing. The key tells when the cart changed under the alert. */
	let asked = $state<{ index: number; key: string } | null>(null);
	let removeError = $state<ApiError | null>(null);
	let removedMessage = $state('');
	let removedStatus = $state<HTMLElement>();
	const askedOffer = $derived(asked && booking.cart[asked.index]?.key === asked.key ? booking.cart[asked.index]! : null);

	async function removeRoom() {
		if (!asked || !askedOffer || booking.busy) return;
		const name = askedOffer.name;
		removeError = await booking.removeRoom(asked.index);
		if (removeError) return;
		asked = null;
		removedMessage = `${name} was removed from your booking.`;
		await tick();
		// The button that had the focus is gone.
		removedStatus?.focus({ preventScroll: true });
	}
	// The layout pads the page by this much, so the fixed booking bar never covers the footer.
	$effect(() => {
		const root = document.documentElement.style;
		root.setProperty('--bottom-bar', `${booking.view && booking.cart.length ? bottomBarHeight : 0}px`);
		return () => root.removeProperty('--bottom-bar');
	});
</script>

{#if booking.loginFor}
	<LoginDialog
		slug={booking.slug}
		{hotelName}
		{mailEnabled}
		onclose={() => (booking.loginFor = null)}
		onlogin={booking.afterLogin}
	/>
{/if}

{#if booking.picking}
	<dialog bind:this={booking.dialog} onclose={() => (booking.picking = null)} aria-labelledby="pick-title" class="m-auto max-h-[calc(100dvh-1rem)] w-[min(40rem,calc(100vw-1rem))] overflow-y-auto rounded-lg p-3 shadow-xl backdrop:bg-brand-700/60 sm:p-4">
		<form onsubmit={booking.addRoom} class="space-y-2">
			<div class="flex items-start justify-between gap-3">
				<h2 id="pick-title" class="text-lg leading-tight font-semibold">{booking.picking.name} <span class="block text-sm font-normal text-slate-600">{booking.picking.plan.name}</span></h2>
				<button type="button" class="btn-secondary h-8 w-8 shrink-0 justify-center p-0" aria-label="Close" onclick={() => booking.dialog?.close()}>✕</button>
			</div>
			<GuestPicker bind:rooms={booking.rooms} bind:adults={booking.adults} bind:children={booking.children} maxRooms={5 - booking.cart.length} limits={booking.picking} />
			<p class="text-sm text-slate-600" aria-live="polite">
				{booking.picking.plan.includedOccupancy} guest{booking.picking.plan.includedOccupancy > 1 ? 's' : ''} included in this rate{perRoom}.
				{#if extras && !partyProblem}<span class="block font-semibold text-slate-900">{extras}{perRoom}.</span>{/if}
			</p>
			{#key booking.calendarVersion}
				<BookingCalendar slug={booking.slug} roomTypeId={booking.picking.roomTypeId} rate={{ id: booking.picking.ratePlanId, name: booking.picking.plan.name }} party={clampParty(booking.picking, party)} holdId={booking.draft.holdId || undefined} bind:checkIn={booking.pickIn} bind:checkOut={booking.pickOut} />
			{/key}
			{#if booking.pickIn && booking.pickOut && !partyProblem}
				<PickTotal slug={booking.slug} offerKey={booking.picking.key} checkIn={booking.pickIn} checkOut={booking.pickOut} adults={booking.adults} children={booking.children} rooms={booking.rooms} holdId={booking.draft.holdId || undefined} {currency} bind:unavailable />
			{/if}
			{#if booking.cart.length}<p class="text-xs text-slate-500">All rooms in one booking share these dates and guest numbers.</p>{/if}
			<ErrorNote error={booking.pickError} />
			{#if booking.pickProblem && !unavailable && !partyProblem}<p role="alert" class="text-sm text-rose-700">{booking.pickProblem}</p>{/if}
			<button class="btn-primary w-full" disabled={!booking.pickIn || !booking.pickOut || booking.busy || unavailable || !!partyProblem}>Add {booking.rooms > 1 ? `${booking.rooms} rooms` : 'room'}</button>
		</form>
	</dialog>
{/if}

{#if booking.view && booking.cart.length}
	<section aria-label="Your booking" bind:offsetHeight={bottomBarHeight} class="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white shadow-[0_-4px_16px_rgb(35_51_41/0.1)]">
		<div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-8">
			<ul class="max-h-32 min-w-0 flex-1 basis-72 overflow-y-auto text-sm">
				{#each booking.cart as o, i (i)}
					<li class="flex items-center justify-between gap-3 sm:justify-start">
						<span class="min-w-0 truncate">{o.name} · {o.plan.name}</span>
						<button type="button" class="grid h-8 w-8 shrink-0 place-items-center rounded-full text-slate-500 enabled:hover:text-rose-700 disabled:cursor-not-allowed disabled:text-slate-300" title="Remove" aria-label="Remove room {i + 1}: {o.name}, {o.plan.name}" disabled={booking.busy} onclick={() => {
							removeError = null;
							asked = { index: i, key: o.key };
						}}><svg aria-hidden="true" class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></svg></button>
					</li>
				{/each}
			</ul>
			<div class="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
				<HoldTimer deadline={booking.session.deadline} onrefresh={() => (booking.busy ? undefined : booking.resync())} />
				<p class="text-right" aria-live="polite">
					<span class="block text-xs text-slate-600">{booking.cart.length} room{booking.cart.length > 1 ? 's' : ''}, incl. taxes</span>
					<span class="text-lg font-semibold">{money(cartTotal(booking.cart))}</span>
				</p>
				<button type="button" class="btn-primary" disabled={booking.busy} onclick={booking.toCheckout}>Continue</button>
			</div>
		</div>
	</section>
{/if}

<p bind:this={removedStatus} role="status" tabindex="-1" class="sr-only">{removedMessage}</p>

{#if askedOffer}
	<RemoveRoomDialog offer={askedOffer} last={false} busy={booking.busy} error={removeError} onremove={removeRoom} onclose={() => (asked = null)} />
{/if}
