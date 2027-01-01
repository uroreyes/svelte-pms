<!-- Booking lookup by code and last name; used by the lookup page and My bookings. -->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { ask } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { diffDays, formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import PriceBreakdown from '$lib/shared/ui/PriceBreakdown.svelte';
	import { GetConfirmation, type BookingConfirmationView } from '$lib/features/booking-engine/get-confirmation/contract';
	import BookingPaymentView from '$lib/features/booking-engine/ui/BookingPaymentView.svelte';

	let {
		slug,
		initialCode = '',
		initialLastName = '',
		titleTag = 'h2',
		paying = $bindable(false)
	}: {
		slug: string;
		initialCode?: string;
		initialLastName?: string;
		titleTag?: 'h1' | 'h2';
		/** True while the payment view replaces the form, so the page can drop its own title. */
		paying?: boolean;
	} = $props();

	let code = $state(untrack(() => initialCode));
	let lastName = $state(untrack(() => initialLastName));
	let booking = $state<BookingConfirmationView | null>(null);
	let error = $state<ApiError | null>(null);

	async function find() {
		const r = await ask(GetConfirmation, { property: slug, code: code.trim().toUpperCase(), lastName });
		booking = r.ok ? r.data : null;
		error = r.ok ? null : r.error;
		paying = booking?.payment != null;
	}

	function lookup(e: SubmitEvent) {
		e.preventDefault();
		void find();
	}

	// A signed-in guest arriving from "Payment instructions" has both already.
	onMount(() => {
		if (initialCode && initialLastName) void find();
	});

	const roomStatusText = (status: string) => (status === 'PENDING' ? 'awaiting payment confirmation' : status.replace('_', ' ').toLowerCase());
</script>

{#if booking?.payment}
	<BookingPaymentView
		{slug}
		{titleTag}
		guestName={booking.guestName}
		bookingCode={booking.payment.bookingCode}
		checkIn={booking.checkIn}
		checkOut={booking.checkOut}
		nights={diffDays(booking.checkIn, booking.checkOut)}
		rooms={booking.rooms.map((r) => ({ code: r.confirmationCode, name: r.roomTypeName, planName: r.ratePlanName, nights: r.nights, totalCents: r.totalCents }))}
		totalCents={booking.totalCents}
		currency={booking.currency}
		paymentChoice="BANK_TRANSFER"
		depositCents={booking.payment.depositDueCents}
		transfer={{ channel: booking.payment.channel, email: booking.payment.email, qrId: booking.payment.qrId, details: booking.payment.details }}
	/>
	<button type="button" class="btn-secondary mt-4 min-h-11" onclick={() => { booking = null; paying = false; }}>Look up another booking</button>
{:else}
	<div class="mx-auto max-w-lg">
		<form onsubmit={lookup} class="card space-y-4 p-5 sm:p-6">
			<div><label class="label" for="c-code">Confirmation code</label><input id="c-code" class="input font-mono uppercase" bind:value={code} required maxlength="12" /></div>
			<div><label class="label" for="c-ln">Last name</label><input id="c-ln" class="input" bind:value={lastName} required maxlength="60" /></div>
			<ErrorNote {error} />
			<button class="btn-primary w-full">Look up</button>
		</form>
		{#if booking}
			<section class="card mt-4 space-y-2 p-4 text-sm">
				<p class="font-semibold">{booking.propertyName}</p>
				<p class="font-mono text-lg">{booking.confirmationCode}</p>
				<p>{booking.guestName} · {formatDate(booking.checkIn)} → {formatDate(booking.checkOut)}</p>
				<ul class="divide-y divide-slate-100">
					{#each booking.rooms as room (room.confirmationCode)}
						<li class="space-y-2 py-1.5">
							<p>{room.roomTypeName} · {room.ratePlanName} <span class="text-xs text-slate-500">({room.adults} adult(s){room.children ? `, ${room.children} child(ren)` : ''} · {roomStatusText(room.status)} · {room.confirmationCode})</span></p>
							<PriceBreakdown nights={room.nights} totalCents={room.totalCents} currency={booking.currency} totalLabel="Room total" />
						</li>
					{/each}
				</ul>
				<p class="text-right">Total <b>{formatMoney(booking.totalCents, booking.currency)}</b></p>
			</section>
		{/if}
	</div>
{/if}
