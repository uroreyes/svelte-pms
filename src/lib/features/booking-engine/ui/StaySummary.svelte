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
		taxNotes,
		image,
		checkInTime,
		checkOutTime,
		importantInfo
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
	} = $props();

	const money = (c: number) => formatMoney(c, currency);
	const nights = $derived(diffDays(checkIn, checkOut));
	const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
</script>

<aside class="card overflow-hidden text-sm">
	{#if image}<img src={image.src} alt={image.alt} class="h-36 w-full object-cover sm:h-48 lg:h-40" />{/if}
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

		<ul class="space-y-3">
			{#each offers as o, i (i)}
				<li>
					<div class="flex items-baseline justify-between gap-3">
						<h3 class="text-lg">{o.name}</h3>
						<p class="font-semibold">{money(o.quote.totalCents)}</p>
					</div>
					<p class="text-slate-600">
						{o.plan.name}{o.plan.breakfastIncluded ? ' · Breakfast included' : ''}
					</p>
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
					<ul>
						{#if offers.length > 1}<li class="font-semibold">{o.name}</li>{/if}
						{#each o.quote.nights as n (n.date)}<li class="flex justify-between gap-2 py-0.5"><span>{formatDate(n.date)}</span><span>{money(n.rateCents)}</span></li>{/each}
						{#each o.quote.taxes as t (t.name)}<li class="flex justify-between gap-2 py-0.5"><span>{t.name}</span><span>{money(t.amountCents)}</span></li>{/each}
					</ul>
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
