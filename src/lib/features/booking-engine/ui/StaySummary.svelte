<script lang="ts">
	import { diffDays, formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import type { AvailabilityOffer } from '../search-availability/contract';
	import { cartTotal } from '../wizard';

	let {
		hotelName,
		offers,
		checkIn,
		checkOut,
		party,
		currency,
		taxNotes
	}: {
		hotelName: string;
		offers: AvailabilityOffer[];
		checkIn: string;
		checkOut: string;
		party: { adults: number; children: number };
		currency: string;
		taxNotes: string[];
	} = $props();

	const money = (c: number) => formatMoney(c, currency);
	const nights = $derived(diffDays(checkIn, checkOut));
</script>

<aside class="card h-fit space-y-3 p-4 text-sm lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
	<div>
		<h2 class="font-semibold">Your stay</h2>
		<p class="break-words">{hotelName}</p>
		<p>{formatDate(checkIn)} → {formatDate(checkOut)} · {nights} night{nights > 1 ? 's' : ''}</p>
		<p class="text-xs text-slate-500">{party.adults} adult(s){party.children ? `, ${party.children} child(ren)` : ''} per room · {offers.length} room(s)</p>
	</div>
	{#each offers as o, i (i)}
		<div class="border-t border-slate-200 pt-3">
			<h3 class="font-medium">{o.name}</h3>
			<p>{o.plan.name}</p>
			<div class="mt-1 flex flex-wrap gap-1.5 text-xs">
				{#if o.plan.breakfastIncluded}<span class="rounded bg-emerald-50 px-1.5 text-emerald-800">Breakfast included</span>{/if}
				{#if !o.plan.refundable}<span class="rounded bg-amber-50 px-1.5 text-amber-800">Non-refundable</span>{:else}<span class="rounded bg-slate-100 px-1.5">{o.plan.freeCancellationDays != null ? `Free cancellation until ${o.plan.freeCancellationDays} day(s) before` : 'Refundable'}</span>{/if}
			</div>
			<ul class="mt-2 text-xs text-slate-500">
				{#each o.quote.nights as n (n.date)}<li class="flex justify-between gap-2 py-0.5"><span>{formatDate(n.date)}</span><span>{money(n.rateCents)}</span></li>{/each}
				{#each o.quote.taxes as t (t.name)}<li class="flex justify-between gap-2 py-0.5"><span>{t.name}</span><span>{money(t.amountCents)}</span></li>{/each}
			</ul>
			<p class="mt-1 flex justify-between gap-2"><span>Room total</span><span>{money(o.quote.totalCents)}</span></p>
		</div>
	{/each}
	<p class="flex justify-between gap-2 border-t border-slate-200 pt-2 text-base font-semibold"><span>Total, incl. taxes</span><span>{money(cartTotal(offers))}</span></p>
	{#if taxNotes.length}<p class="text-xs text-slate-500">Taxes: {taxNotes.join(' · ')}</p>{/if}
</aside>
