<script lang="ts">
	import { formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import type { AvailabilityOffer } from '../search-availability/contract';
	import { cartTotal } from '../wizard';

	let {
		offers,
		checkIn,
		checkOut,
		party,
		currency,
		onremove
	}: {
		offers: AvailabilityOffer[];
		checkIn: string;
		checkOut: string;
		party: { adults: number; children: number };
		currency: string;
		onremove?: (index: number) => void;
	} = $props();
</script>

<aside class="card h-fit space-y-3 p-4 lg:sticky lg:top-4">
	<h2 class="font-semibold">Your stay</h2>
	<p class="text-xs text-slate-500">{formatDate(checkIn)} → {formatDate(checkOut)} · {party.adults} adult(s){party.children ? `, ${party.children} child(ren)` : ''} per room</p>
	{#each offers as o, i (i)}
		<div class="flex items-start justify-between gap-2 text-sm">
			<span>{o.name}<br /><span class="text-xs text-slate-500">{o.plan.name}</span></span>
			<span class="text-right">
				{formatMoney(o.quote.totalCents, currency)}
				{#if onremove}<br /><button type="button" class="text-xs text-rose-700 hover:underline" aria-label="Remove {o.name}, {o.plan.name}" onclick={() => onremove(i)}>Remove</button>{/if}
			</span>
		</div>
	{:else}
		<p class="text-sm text-slate-400">Add up to 5 rooms.</p>
	{/each}
	{#if offers.length}<div class="flex justify-between border-t border-slate-200 pt-2 font-semibold"><span>Total</span><span>{formatMoney(cartTotal(offers), currency)}</span></div>{/if}
</aside>
