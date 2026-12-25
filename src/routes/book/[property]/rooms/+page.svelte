<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { ask } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import BookingCalendar from '$lib/features/booking-engine/get-calendar/BookingCalendar.svelte';
	import { SearchAvailability, type AvailabilityOffer, type AvailabilityView } from '$lib/features/booking-engine/search-availability/contract';
	import StaySummary from '$lib/features/booking-engine/ui/StaySummary.svelte';
	import { loadDraft, resolveCart, saveDraft, stepPath } from '$lib/features/booking-engine/wizard';

	let { data } = $props();
	// svelte-ignore state_referenced_locally
	let draft = $state(loadDraft(data.slug));
	$effect(() => saveDraft(data.slug, draft));

	let view = $state<AvailabilityView | null>(null);
	/** Cart: one offer per room, mirrored into `draft.rooms`. */
	let cart = $state<AvailabilityOffer[]>([]);
	let notice = $state('');
	let error = $state<ApiError | null>(null);
	let searching = $state(true);
	/** Room type whose calendar is open, and the dates picked in it. */
	let openType = $state<string | null>(null);
	let pickIn = $state<string | null>(null);
	let pickOut = $state<string | null>(null);

	const money = (c: number) => formatMoney(c, view?.property.currency ?? 'USD');
	const groups = $derived(view ? [...new Set(view.offers.map((o) => o.roomTypeId))].map((id) => view!.offers.filter((o) => o.roomTypeId === id)) : []);
	const inCart = (roomTypeId: string) => cart.filter((c) => c.roomTypeId === roomTypeId).length;

	onMount(() => void search());

	function setCart(offers: AvailabilityOffer[]) {
		cart = offers;
		draft.rooms = offers.map((o) => ({ roomTypeId: o.roomTypeId, ratePlanId: o.ratePlanId }));
	}

	async function search() {
		const { checkIn, checkOut, adults, children } = draft;
		if (!checkIn || !checkOut) return; // the load guard already requires both
		searching = true;
		error = null;
		const r = await ask(SearchAvailability, { property: data.slug, checkIn, checkOut, adults, children });
		searching = false;
		if (!r.ok) {
			view = null;
			error = r.error;
			return;
		}
		const { kept, dropped } = resolveCart(draft.rooms, r.data.offers);
		notice = dropped > 0 ? `${dropped} room(s) are no longer available for these dates and were removed.` : draft.notice;
		draft.notice = '';
		setCart(kept);
		view = r.data;
	}

	function openCalendar(roomTypeId: string) {
		if (openType === roomTypeId) return;
		openType = roomTypeId;
		pickIn = draft.checkIn;
		pickOut = draft.checkOut;
	}

	function addRoom(offer: AvailabilityOffer) {
		setCart([...cart, offer]);
		openCalendar(offer.roomTypeId);
	}

	function changeStay() {
		draft.checkIn = pickIn;
		draft.checkOut = pickOut;
		void search();
	}

	async function review() {
		saveDraft(data.slug, draft);
		await goto(appPath(stepPath(data.slug, 'review')));
	}
</script>

<svelte:head><title>Choose your rooms{view ? ` · ${view.property.name}` : ''}</title></svelte:head>

<main class="mx-auto max-w-5xl p-4 sm:p-8">
	<h1 class="mb-1 text-2xl font-semibold">Choose your rooms</h1>
	<p class="mb-6 text-sm"><a class="text-brand-700 hover:underline" href={appPath(stepPath(data.slug, 'dates'))}>Change dates</a></p>

	<ErrorNote {error} />
	{#if searching}<p role="status" class="text-sm text-slate-500">Checking availability…</p>{/if}

	{#if view}
		{#if notice}<p role="status" class="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{notice}</p>{/if}
		{#if view.offers.every((o) => !o.bookable)}
			<p role="status" class="mt-4 text-sm text-rose-700">No room can be booked for these exact dates. See the reason on each room, or try different dates.</p>
		{/if}
		<div class="mt-4 grid gap-4 lg:grid-cols-[1fr_300px]">
			<div class="min-w-0 space-y-3">
				{#each groups as offers (offers[0]!.roomTypeId)}
					{@const first = offers[0]!}
					{@const open = openType === first.roomTypeId}
					<article class="card p-4">
						<div class="mb-2 flex items-baseline justify-between">
							<h2 class="font-semibold">{first.name}</h2>
							<span class="text-xs text-slate-500">Sleeps {first.maxOccupancy}{first.fewLeft ? ` · only ${first.fewLeft} left` : ''}</span>
						</div>
						{#if first.amenities.length}<p class="mb-2 text-xs text-slate-500">{first.amenities.join(' · ')}</p>{/if}
						<ul class="divide-y divide-slate-100">
							{#each offers as o (o.key)}
								<li class="flex flex-wrap items-center justify-between gap-3 py-2 {o.bookable ? '' : 'opacity-60'}">
									<div class="text-sm">
										<div class="font-medium">{o.plan.name}</div>
										<div class="flex flex-wrap gap-1.5 text-xs">
											{#if o.plan.breakfastIncluded}<span class="rounded bg-emerald-50 px-1.5 text-emerald-800">Breakfast included</span>{/if}
											{#if !o.plan.refundable}<span class="rounded bg-amber-50 px-1.5 text-amber-800">Non-refundable</span>{:else if o.plan.freeCancellationDays != null}<span class="rounded bg-slate-100 px-1.5">Free cancellation until {o.plan.freeCancellationDays} day(s) before</span>{/if}
											{#if o.message}<span class="text-rose-700">{o.message}</span>{/if}
										</div>
										<details class="text-xs text-slate-500">
											<summary class="cursor-pointer">Price details</summary>
											<ul>{#each o.quote.nights as n (n.date)}<li>{n.date}: {money(n.rateCents)}</li>{/each}</ul>
											{#each o.quote.taxes as t (t.name)}<p>{t.name}: {money(t.amountCents)}</p>{/each}
										</details>
									</div>
									<div class="ml-auto text-right">
										<div class="font-semibold">{money(o.quote.totalCents)}</div>
										<div class="text-xs text-slate-500">per room, incl. taxes</div>
										<button type="button" class="btn-primary mt-1" aria-label="Add room: {o.name}, {o.plan.name}" disabled={searching || !o.bookable || cart.length >= 5 || inCart(o.roomTypeId) >= o.maxRooms} onclick={() => addRoom(o)}>Add room</button>
									</div>
								</li>
							{/each}
						</ul>
						<button type="button" class="btn-secondary mt-2" aria-label="Availability: {first.name}" aria-expanded={open} onclick={() => (open ? (openType = null) : openCalendar(first.roomTypeId))}>Availability</button>
						{#if open}
							<div class="mt-3 space-y-3 border-t border-slate-200 pt-3">
								<BookingCalendar slug={data.slug} roomTypeId={first.roomTypeId} bind:checkIn={pickIn} bind:checkOut={pickOut} />
								{#if pickIn && pickOut && (pickIn !== draft.checkIn || pickOut !== draft.checkOut)}
									<button type="button" class="btn-primary" disabled={searching} onclick={changeStay}>Change stay to {formatDate(pickIn)} → {formatDate(pickOut)}</button>
								{/if}
							</div>
						{/if}
					</article>
				{/each}
				{#if view.property.taxNotes.length}<p class="text-xs text-slate-500">Taxes: {view.property.taxNotes.join(' · ')}</p>{/if}
			</div>

			<div class="h-fit space-y-3 lg:sticky lg:top-4">
				<StaySummary offers={cart} checkIn={view.checkIn} checkOut={view.checkOut} party={view.party} currency={view.property.currency} onremove={(i) => setCart(cart.filter((_, j) => j !== i))} />
				<button type="button" class="btn-primary w-full" disabled={searching || cart.length === 0} onclick={review}>Review booking</button>
			</div>
		</div>
	{/if}
</main>
