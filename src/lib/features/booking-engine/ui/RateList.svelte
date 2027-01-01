<!-- The rates of one room, each with its nightly room rate and "Book now". Taxes are added up in the booking dialog. -->
<script lang="ts">
	import { formatMoney } from '$lib/shared/domain/money';
	import { extrasText } from '$lib/shared/domain/price-lines';
	import PriceBreakdown from '$lib/shared/ui/PriceBreakdown.svelte';
	import type { AvailabilityOffer } from '../search-availability/contract';
	import PriceNote from './PriceNote.svelte';

	let { offers, currency, disabled, onbook }: { offers: AvailabilityOffer[]; currency: string; disabled: boolean; onbook: (offer: AvailabilityOffer) => void } = $props();

	const money = (c: number) => formatMoney(c, currency);
	/** Nights can differ (weekends, holidays): the rate shown is the lowest one. */
	const rateOf = (o: AvailabilityOffer) => Math.min(...o.quote.nights.map((n) => n.rateCents));
	const note = (o: AvailabilityOffer) => {
		const nights = o.quote.nights.length;
		return `Starts at ${money(rateOf(o))} a night for one room, before taxes. Total for ${nights} night${nights > 1 ? 's' : ''}, including taxes: ${money(o.quote.totalCents)}.`;
	};
	const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
</script>

<ul class="mt-3 divide-y divide-slate-200 border-t border-slate-200">
	{#each offers as o (o.key)}
		{@const extras = extrasText(o.quote.nights[0], money)}
		<li class="py-4 text-sm last:pb-0">
			<div class="flex items-baseline justify-between gap-3">
				<h3 class="text-lg">{o.plan.name}</h3>
				<p class="relative shrink-0 text-slate-600"><span class="text-xl font-bold text-slate-900 tabular-nums">{money(rateOf(o))}</span><PriceNote text={note(o)} /> a night</p>
			</div>
			<div class="flex flex-wrap items-end justify-between gap-3">
				<div class="min-w-0">
					{#if o.plan.breakfastIncluded}<p class="text-emerald-800">Breakfast included</p>{/if}
					{#if !o.plan.refundable}<p class="text-amber-800">No refund if you cancel</p>{:else if o.plan.freeCancellationDays != null}<p class="text-slate-600">Free cancellation until {days(o.plan.freeCancellationDays)} before</p>{/if}
					{#if extras}<p class="text-slate-600">Price includes {extras}</p>{/if}
					{#if o.message}<p class="text-rose-700">{o.message}</p>{/if}
					<details class="text-slate-600">
						<summary class="cursor-pointer py-1 underline decoration-slate-300 underline-offset-4">Price details</summary>
						<div class="py-1"><PriceBreakdown nights={o.quote.nights} taxes={o.quote.taxes} totalCents={o.quote.totalCents} {currency} showNights /></div>
					</details>
				</div>
				<button type="button" class="btn-primary ml-auto" aria-label="Book now: {o.name}, {o.plan.name}" {disabled} onclick={() => onbook(o)}>Book now</button>
			</div>
		</li>
	{:else}
		<li class="py-4 text-slate-600">No rates are offered for this room on these dates.</li>
	{/each}
</ul>
