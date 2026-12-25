<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { ask } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { SearchAvailability, type AvailabilityOffer, type AvailabilityView } from '$lib/features/booking-engine/search-availability/contract';
	import { cartTotal, loadDraft, resolveCart, saveDraft, stepPath } from '$lib/features/booking-engine/wizard';

	let { data } = $props();
	// svelte-ignore state_referenced_locally
	let draft = $state(loadDraft(data.slug));
	$effect(() => saveDraft(data.slug, draft));

	let view = $state<AvailabilityView | null>(null);
	let offers = $state<AvailabilityOffer[]>([]);
	let error = $state<ApiError | null>(null);

	const money = (c: number) => formatMoney(c, view?.property.currency ?? 'USD');

	async function load(isCurrent: () => boolean) {
		// The page guard ensures both dates are set.
		const r = await ask(SearchAvailability, { property: data.slug, checkIn: draft.checkIn!, checkOut: draft.checkOut!, adults: draft.adults, children: draft.children });
		if (!isCurrent()) return;
		if (!r.ok) {
			error = r.error;
			return;
		}
		const { kept, dropped } = resolveCart(draft.rooms, r.data.offers);
		if (dropped > 0) {
			draft.rooms = kept.map((o) => ({ roomTypeId: o.roomTypeId, ratePlanId: o.ratePlanId }));
			draft.notice = `${dropped} room(s) are no longer available for these dates and were removed.`;
			saveDraft(data.slug, draft);
			await goto(appPath(stepPath(data.slug, 'rooms')), { replaceState: true });
			return;
		}
		offers = kept;
		view = r.data;
	}

	onMount(() => {
		let mounted = true;
		void load(() => mounted);
		return () => (mounted = false);
	});
</script>

<svelte:head><title>Review your booking</title></svelte:head>

<main class="mx-auto max-w-3xl p-4 sm:p-8">
	<h1 class="mb-1 text-2xl font-semibold">Review your booking</h1>
	{#if error}
		<div class="mt-4 space-y-3">
			<ErrorNote {error} />
			<a class="text-sm text-brand-700 hover:underline" href={appPath(stepPath(data.slug, 'dates'))}>Change dates</a>
		</div>
	{:else if !view}
		<p role="status" class="mt-4 text-sm text-slate-500">Checking availability…</p>
	{:else}
		<p class="mb-6 text-sm text-slate-500">{view.property.name}</p>
		<section class="card p-4 text-sm">
			<h2 class="mb-2 font-semibold">Your stay</h2>
			<p>{formatDate(view.checkIn)} → {formatDate(view.checkOut)} · {view.nights} night{view.nights > 1 ? 's' : ''}</p>
			<p class="text-slate-500">{view.party.adults} adult(s){view.party.children ? `, ${view.party.children} child(ren)` : ''} per room · {offers.length} room(s)</p>
		</section>

		{#each offers as o, i (i)}
			<article class="card mt-4 p-4 text-sm">
				<div class="flex items-baseline justify-between gap-3">
					<h2 class="font-semibold">{o.name}</h2>
					<span class="font-semibold">{money(o.quote.totalCents)}</span>
				</div>
				<p>{o.plan.name}</p>
				<div class="mt-1 flex flex-wrap gap-1.5 text-xs">
					{#if o.plan.breakfastIncluded}<span class="rounded bg-emerald-50 px-1.5 text-emerald-800">Breakfast included</span>{/if}
					{#if !o.plan.refundable}<span class="rounded bg-amber-50 px-1.5 text-amber-800">Non-refundable</span>{:else if o.plan.freeCancellationDays != null}<span class="rounded bg-slate-100 px-1.5">Free cancellation until {o.plan.freeCancellationDays} day(s) before</span>{/if}
				</div>
				<ul class="mt-3 divide-y divide-slate-100">
					{#each o.quote.nights as n (n.date)}<li class="flex justify-between py-1"><span>{formatDate(n.date)}</span><span>{money(n.rateCents)}</span></li>{/each}
				</ul>
				{#each o.quote.taxes as t (t.name)}<p class="flex justify-between py-0.5 text-xs text-slate-500"><span>{t.name}</span><span>{money(t.amountCents)}</span></p>{/each}
			</article>
		{/each}

		{#if view.property.taxNotes.length}<p class="mt-3 text-xs text-slate-500">Taxes: {view.property.taxNotes.join(' · ')}</p>{/if}
		<p class="mt-4 flex justify-between border-t border-slate-200 pt-3 text-lg font-semibold"><span>Total, incl. taxes</span><span>{money(cartTotal(offers))}</span></p>
		<div class="mt-6 flex flex-wrap items-center justify-between gap-3">
			<a class="text-sm text-brand-700 hover:underline" href={appPath(stepPath(data.slug, 'rooms'))}>Back to rooms</a>
			<a class="btn-primary" href={appPath(stepPath(data.slug, 'billing'))}>Proceed to checkout</a>
		</div>
	{/if}
</main>
