<script lang="ts">
	import BookingPaymentView, { paymentText, paymentTitle } from '$lib/features/booking-engine/ui/BookingPaymentView.svelte';
	import BookingSteps from '$lib/features/booking-engine/ui/BookingSteps.svelte';
	import PageBand from '$lib/features/booking-engine/ui/PageBand.svelte';

	let { data } = $props();
	const done = $derived(data.done);
	// `transfer` is also missing on records saved before transfers awaited confirmation.
	const transfer = $derived(done.transfer ?? null);
</script>

<svelte:head><title>{transfer ? 'Booking received — awaiting payment confirmation' : 'Booking confirmed'}</title></svelte:head>

<main class="flex-1 bg-slate-50">
	<PageBand title={paymentTitle(transfer !== null)} text={paymentText(transfer !== null, done.guestName)}>
		<div class="mt-5"><BookingSteps current={transfer ? 2 : 3} /></div>
	</PageBand>
	<div class="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
	<BookingPaymentView
		slug={data.slug}
		guestName={done.guestName}
		bookingCode={done.booking.confirmationCode}
		checkIn={done.checkIn}
		checkOut={done.checkOut}
		nights={done.nights}
		rooms={done.booking.rooms.map((r, i) => ({ code: r.confirmationCode, name: done.rooms[i]?.name, planName: done.rooms[i]?.planName, nights: done.rooms[i]?.nights, totalCents: r.totalCents }))}
		totalCents={done.booking.totalCents}
		currency={done.currency}
		paymentChoice={done.paymentChoice}
		depositCents={done.depositCents}
		{transfer}
		lookupLink
		heading={false}
	/>
	</div>
</main>
