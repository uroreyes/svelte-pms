<script lang="ts">
	import BookingPaymentView from '$lib/features/booking-engine/ui/BookingPaymentView.svelte';

	let { data } = $props();
	const done = $derived(data.done);
	// `transfer` is also missing on records saved before transfers awaited confirmation.
	const transfer = $derived(done.transfer ?? null);
</script>

<svelte:head><title>{transfer ? 'Booking received — awaiting payment confirmation' : 'Booking confirmed'}</title></svelte:head>

<main class="mx-auto max-w-5xl p-4 sm:p-8">
	<BookingPaymentView
		slug={data.slug}
		guestName={done.guestName}
		bookingCode={done.booking.confirmationCode}
		checkIn={done.checkIn}
		checkOut={done.checkOut}
		nights={done.nights}
		rooms={done.booking.rooms.map((r, i) => ({ code: r.confirmationCode, name: done.rooms[i]?.name, planName: done.rooms[i]?.planName, totalCents: r.totalCents }))}
		totalCents={done.booking.totalCents}
		currency={done.currency}
		paymentChoice={done.paymentChoice}
		depositCents={done.depositCents}
		{transfer}
		lookupLink
	/>
</main>
