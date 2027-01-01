<!-- Price of the stay picked in the booking dialog: nights, taxes and the total. -->
<script lang="ts">
	import { ask } from '$lib/shared/cqrs/client';
	import PriceBreakdown from '$lib/shared/ui/PriceBreakdown.svelte';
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
		currency,
		unavailable = $bindable(false)
	}: { slug: string; offerKey: string; checkIn: string; checkOut: string; adults: number; children: number; rooms: number; holdId?: string; currency: string; /** The reason is shown here, so the dialog need not repeat it. */ unavailable?: boolean } = $props();

	let offer = $state.raw<AvailabilityOffer | null>(null);
	let stale = $state(true);

	$effect(() => {
		unavailable = !stale && !!offer && !offer.bookable;
		return () => (unavailable = false);
	});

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
		<PriceBreakdown nights={offer.quote.nights} taxes={offer.quote.taxes} totalCents={offer.quote.totalCents} {rooms} {currency} />
	{:else if offer}
		<p class="text-rose-700">{offer.message ?? 'Not available for these dates.'}</p>
	{:else if stale}
		<p class="text-slate-600">Checking the price…</p>
	{/if}
</div>
