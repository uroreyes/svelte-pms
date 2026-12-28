<!-- Booking lookup by code and last name; used by the lookup page and My bookings. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { ask } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { GetConfirmation, type BookingConfirmationView } from '$lib/features/booking-engine/get-confirmation/contract';
	import TransferInstructions from '$lib/features/booking-engine/ui/TransferInstructions.svelte';

	let { slug, initialCode = '', initialLastName = '' }: { slug: string; initialCode?: string; initialLastName?: string } = $props();

	let code = $state(untrack(() => initialCode));
	let lastName = $state(untrack(() => initialLastName));
	let booking = $state<BookingConfirmationView | null>(null);
	let error = $state<ApiError | null>(null);

	async function lookup(e: SubmitEvent) {
		e.preventDefault();
		const r = await ask(GetConfirmation, { property: slug, code: code.trim().toUpperCase(), lastName });
		booking = r.ok ? r.data : null;
		error = r.ok ? null : r.error;
	}

	const roomStatusText = (status: string) => (status === 'PENDING' ? 'awaiting payment confirmation' : status.replace('_', ' ').toLowerCase());
</script>

<form onsubmit={lookup} class="card space-y-3 p-4">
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
				<li class="flex justify-between py-1.5">
					<span>{room.roomTypeName} · {room.ratePlanName} <span class="text-xs text-slate-500">({room.adults} adult(s){room.children ? `, ${room.children} child(ren)` : ''} · {roomStatusText(room.status)} · {room.confirmationCode})</span></span>
					<span>{formatMoney(room.totalCents, booking.currency)}</span>
				</li>
			{/each}
		</ul>
		<p class="text-right">Total <b>{formatMoney(booking.totalCents, booking.currency)}</b></p>
	</section>
	{#if booking.payment}
		<div class="mt-4">
			<TransferInstructions
				{slug}
				channel={booking.payment.channel}
				email={booking.payment.email}
				qrId={booking.payment.qrId}
				details={booking.payment.details}
				depositCents={booking.payment.depositDueCents}
				currency={booking.currency}
				bookingCode={booking.payment.bookingCode}
			/>
		</div>
	{/if}
{/if}
