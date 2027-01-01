<script lang="ts">
	import { diffDays, formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import { extrasText } from '$lib/shared/domain/price-lines';
	import PriceBreakdown from '$lib/shared/ui/PriceBreakdown.svelte';
	import type { AvailabilityOffer } from '../search-availability/contract';
	import { cartTotal } from '../wizard';

	let {
		hotelName,
		offers,
		checkIn,
		checkOut,
		party,
		currency,
		taxNotes,
		image,
		checkInTime,
		checkOutTime,
		importantInfo,
		message = '',
		disabled = false,
		onremove
	}: {
		hotelName: string;
		offers: AvailabilityOffer[];
		checkIn: string;
		checkOut: string;
		party: { adults: number; children: number };
		currency: string;
		taxNotes: string[];
		/** Photo of the first room, when it has one. */
		image: { src: string; alt: string } | null;
		checkInTime: string | null;
		checkOutTime: string | null;
		importantInfo: string | null;
		/** What just changed, e.g. a removed room. */
		message?: string;
		disabled?: boolean;
		/** The guest pressed the x beside this room. */
		onremove: (index: number) => void;
	} = $props();

	const money = (c: number) => formatMoney(c, currency);
	const nights = $derived(diffDays(checkIn, checkOut));
	const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
</script>

<aside class="card overflow-hidden text-sm">
	{#if image}<img src={image.src} alt={image.alt} class="hidden w-full object-cover sm:block sm:h-48" />{/if}
	<div class="space-y-4 p-5">
		<div>
			<h2 class="text-xl">Your stay</h2>
			<p class="break-words text-slate-600">{hotelName}</p>
		</div>

		<div class="grid grid-cols-2 divide-x divide-slate-200 border-y border-slate-200 py-3">
			{#each [['Check-in', checkIn, checkInTime], ['Check-out', checkOut, checkOutTime]] as [label, date, time] (label)}
				<div class="px-3 first:pl-0">
					<p class="text-slate-500">{label}</p>
					<p class="text-base font-semibold">{formatDate(date!)}</p>
					{#if time}<p class="break-words text-slate-500">{time}</p>{/if}
				</div>
			{/each}
		</div>
		<p>{count(nights, 'night')} · {count(offers.length, 'room')} · {count(party.adults, 'adult')}{party.children ? `, ${count(party.children, 'child', 'children')}` : ''}{offers.length > 1 ? ' per room' : ''}</p>

		<p id="stay-message" role="status" tabindex="-1" class={message ? 'rounded bg-amber-50 px-3 py-2 text-amber-900 outline-none' : 'sr-only'}>{message}</p>
		<ul class="space-y-3">
			{#each offers as o, i (i)}
				{@const extras = extrasText(o.quote.nights[0], money)}
				<li class="relative pl-9">
					<button type="button" class="absolute -top-1.5 -left-2.5 grid size-10 place-items-center rounded-full text-slate-500 enabled:hover:bg-slate-100 enabled:hover:text-rose-700 disabled:cursor-not-allowed disabled:text-slate-300" title="Remove" aria-label="Remove room {i + 1}: {o.name}, {o.plan.name}" {disabled} onclick={() => onremove(i)}>
						<svg aria-hidden="true" class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
					</button>
					<div class="flex items-baseline justify-between gap-3">
						<h3 class="min-w-0 text-lg break-words">{o.name}</h3>
						<p class="font-semibold">{money(o.quote.totalCents)}</p>
					</div>
					<p class="text-slate-600">
						{o.plan.name}{o.plan.breakfastIncluded ? ' · Breakfast included' : ''}
					</p>
					{#if extras}<p class="text-slate-600">{extras}</p>{/if}
					<p class={o.plan.refundable ? 'text-emerald-800' : 'text-amber-800'}>
						{!o.plan.refundable ? 'Non-refundable' : o.plan.freeCancellationDays != null ? `Free cancellation until ${count(o.plan.freeCancellationDays, 'day')} before` : 'Refundable'}
					</p>
				</li>
			{/each}
		</ul>

		<details class="border-t border-slate-200">
			<summary class="cursor-pointer py-3 text-brand-700">Price details</summary>
			<div class="space-y-3 pb-2 text-slate-600">
				{#each offers as o, i (i)}
					<div>
						{#if offers.length > 1}<p class="font-semibold">{o.name}</p>{/if}
						<PriceBreakdown nights={o.quote.nights} taxes={o.quote.taxes} totalCents={o.quote.totalCents} {currency} showNights totalLabel="Room total" />
					</div>
				{/each}
				{#if taxNotes.length}<p class="text-xs text-slate-500">Taxes: {taxNotes.join(' · ')}</p>{/if}
			</div>
		</details>

		<p class="flex items-baseline justify-between gap-2 border-t border-slate-200 pt-4">
			<span class="font-semibold">Total, incl. taxes</span>
			<span class="text-2xl font-semibold">{money(cartTotal(offers))}</span>
		</p>

		{#if importantInfo}
			<div class="rounded bg-brand-50 p-3">
				<p class="font-semibold">Good to know</p>
				<p class="break-words whitespace-pre-line text-slate-700">{importantInfo}</p>
			</div>
		{/if}
	</div>
</aside>
