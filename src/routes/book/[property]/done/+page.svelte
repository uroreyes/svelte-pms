<script lang="ts">
	import { formatDate } from '$lib/shared/domain/dates';
	import { BOOKING_PAYMENT_LABEL } from '$lib/shared/domain/enums';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';

	let { data } = $props();
	const done = $derived(data.done);
</script>

<svelte:head><title>Booking confirmed</title></svelte:head>

<main class="mx-auto max-w-5xl p-4 sm:p-8">
	<section class="card space-y-3 p-6">
		<h1 class="text-lg font-semibold text-emerald-700">Booking confirmed</h1>
		<p class="text-sm">Thank you, {done.guestName}. Your booking code is</p>
		<p class="font-mono text-3xl font-bold tracking-widest">{done.booking.confirmationCode}</p>
		<p class="text-sm text-slate-600">{formatDate(done.checkIn)} → {formatDate(done.checkOut)} · {done.nights} night{done.nights > 1 ? 's' : ''}</p>
		<ul class="divide-y divide-slate-100 text-sm">
			{#each done.booking.rooms as room, i (room.confirmationCode)}
				<li class="flex justify-between gap-3 py-1.5"><span>{done.rooms[i]?.name} · {done.rooms[i]?.planName} <span class="font-mono text-xs text-slate-500">{room.confirmationCode}</span></span><span>{formatMoney(room.totalCents, done.currency)}</span></li>
			{/each}
		</ul>
		<p class="text-right font-semibold">Total {formatMoney(done.booking.totalCents, done.currency)}</p>
		<div class="space-y-1 border-t border-slate-200 pt-3 text-sm">
			<p>Payment: <b>{BOOKING_PAYMENT_LABEL[done.paymentChoice]}</b></p>
			{#if done.paymentChoice === 'BANK_TRANSFER'}
				{#if done.depositCents != null}
					<p class="font-semibold">Deposit now: {formatMoney(done.depositCents, done.currency)}</p>
					<p>Balance at the hotel: {formatMoney(done.booking.totalCents - done.depositCents, done.currency)}</p>
				{/if}
				<p class="whitespace-pre-line break-words">{done.bankTransferDetails}</p>
				<p>Reference: <span class="font-mono font-semibold">{done.booking.confirmationCode}</span></p>
			{/if}
		</div>
		<a class="text-sm text-brand-700 hover:underline" href={appPath(`/book/${data.slug}/confirmation?code=${done.booking.confirmationCode}`)}>Look up this booking later</a>
	</section>
</main>
