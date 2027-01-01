<script lang="ts">
	import { photoPath } from '$lib/shared/domain/photo';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';
	import type { HotelView } from '../get-hotel/contract';
	import type { AvailabilityOffer } from '../search-availability/contract';
	import { roomFacts } from '../room';
	import { fromNightCents } from '../wizard';

	let {
		slug,
		room,
		offers,
		currency,
		href
	}: {
		slug: string;
		room: HotelView['roomTypes'][number];
		/** Null until the first search answers. */
		offers: AvailabilityOffer[] | null;
		currency: string;
		/** The room's own page. */
		href: string;
	} = $props();

	const photo = $derived(room.photos[0]);
	const from = $derived(offers ? fromNightCents(offers) : null);
	const fewLeft = $derived(offers?.[0]?.fewLeft);
</script>

<article class="card flex w-full flex-col overflow-hidden sm:w-[calc(50%-0.75rem)] lg:w-[calc(33.333%-1rem)]">
	{#if photo}<a {href} tabindex="-1" aria-hidden="true"><img src={appPath(photoPath(slug, photo.id))} alt={photo.alt || room.name} loading="lazy" class="aspect-3/2 w-full bg-slate-200 object-cover" /></a>{/if}
	<div class="flex flex-1 flex-col items-center p-6 text-center">
		<h3 class="text-2xl text-balance">{room.name}</h3>
		<p class="mt-1 text-sm text-slate-600">{roomFacts(room)}</p>
		{#if room.description}<p class="mt-3 line-clamp-3 text-pretty text-slate-700">{room.description}</p>{/if}
		<div class="mt-auto w-full pt-5">
			<div class="flex min-h-14 flex-col items-center justify-center">
				{#if from !== null}
					<p class="text-slate-600">From <span class="text-2xl font-bold text-slate-900 tabular-nums">{formatMoney(from, currency)}</span> a night</p>
					{#if fewLeft}<p class="text-sm font-semibold text-amber-800">Only {fewLeft} left</p>{/if}
				{:else if offers}
					<p class="text-sm text-rose-700">{offers[0]?.message ?? 'Not available for these dates.'}</p>
				{/if}
			</div>
			<a class="btn-primary mt-3 min-w-44" aria-label="View details: {room.name}" {href}>View details</a>
		</div>
	</div>
</article>
