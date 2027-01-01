<!-- Price of the stay picked in the booking dialog: nights, taxes and the total. -->
<script lang="ts">
	import { ask } from '$lib/shared/cqrs/client';
	import { formatMoney } from '$lib/shared/domain/money';
	import { SearchAvailability, type AvailabilityOffer } from '../search-availability/contract';

	let {
		slug,
		offerKey,
		checkIn,
		checkOut,
		adults,
		children,
		rooms,
		holdId,
		currency
	}: { slug: string; offerKey: string; checkIn: string; checkOut: string; adults: number; children: number; rooms: number; holdId?: string; currency: string } = $props();

	let offer = $state.raw<AvailabilityOffer | null>(null);
	let stale = $state(true);
	const money = (c: number) => formatMoney(c * rooms, currency);

	$effect(() => {
		const input = { property: slug, checkIn, checkOut, adults, children, holdId };
		const key = offerKey;
		let current = true;
		stale = true;
		// Short wait, so quick clicks on the guest picker send one request.
		const timer = setTimeout(async () => {
			const r = await ask(SearchAvailability, input);
			if (!current) return;
			// A failed price check shows nothing: adding the room checks again and reports the problem.
			offer = r.ok ? (r.data.offers.find((o) => o.key === key) ?? null) : null;
			stale = false;
		}, 250);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});
</script>

<div class={['min-h-28 rounded bg-slate-50 px-4 py-3 text-sm transition-opacity', stale && offer && 'opacity-60']} role="status" aria-busy={stale}>
	{#if offer?.bookable}
		{@const nights = offer.quote.nights.length}
		<dl class="space-y-0.5">
			{#each [{ name: `${nights} night${nights > 1 ? 's' : ''}${rooms > 1 ? ` × ${rooms} rooms` : ''}`, amountCents: offer.quote.subtotalCents }, ...offer.quote.taxes] as line, i (i)}
				<div class="flex justify-between gap-3 text-slate-600"><dt>{line.name}</dt><dd class="tabular-nums">{money(line.amountCents)}</dd></div>
			{/each}
			<div class="flex items-baseline justify-between gap-3 pt-1 font-semibold"><dt>Total, including taxes</dt><dd class="text-lg tabular-nums">{money(offer.quote.totalCents)}</dd></div>
		</dl>
	{:else if offer}
		<p class="text-rose-700">{offer.message ?? 'Not available for these dates.'}</p>
	{:else if stale}
		<p class="text-slate-600">Checking the price…</p>
	{/if}
</div>
