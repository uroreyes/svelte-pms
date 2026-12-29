<script lang="ts">
	import TransferInstructions from '$lib/features/booking-engine/ui/TransferInstructions.svelte';
	import { formatDate } from '$lib/shared/domain/dates';
	import { BOOKING_PAYMENT_LABEL } from '$lib/shared/domain/enums';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';

	let { data } = $props();
	const done = $derived(data.done);
	// Also false for records saved before transfers awaited confirmation (no `transfer` field).
	const heading = $derived(done.transfer ? 'Booking received — awaiting payment confirmation' : 'Booking confirmed');
</script>

<svelte:head><title>{heading}</title></svelte:head>

<main class="mx-auto max-w-5xl p-4 sm:p-8">
	<header class="mb-6 space-y-1">
		<h1 class="text-3xl sm:text-4xl">{done.transfer ? 'One step left: send your payment' : heading}</h1>
		<p class={done.transfer ? 'text-amber-800' : 'text-slate-600'}>
			{#if done.transfer}
				Booking received, awaiting payment confirmation. Thank you, {done.guestName}.
			{:else}
				Thank you, {done.guestName}.
			{/if}
		</p>
	</header>

	<div class={['grid items-start gap-6', done.transfer && 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]']}>
		{#if done.transfer}
			<TransferInstructions
				slug={data.slug}
				channel={done.transfer.channel}
				email={done.transfer.email}
				qrId={done.transfer.qrId}
				details={done.transfer.details}
				depositCents={done.depositCents ?? 0}
				currency={done.currency}
				bookingCode={done.booking.confirmationCode}
			/>
		{/if}

		<section class={['card space-y-4 p-5 text-sm sm:p-6', !done.transfer && 'w-full max-w-xl']} aria-labelledby="stay-heading">
			<h2 id="stay-heading" class="text-lg font-semibold">Your stay</h2>
			<div>
				<p class="text-slate-600">Booking code</p>
				<p class="font-mono text-2xl font-bold tracking-widest break-all">{done.booking.confirmationCode}</p>
			</div>
			<p>{formatDate(done.checkIn)} to {formatDate(done.checkOut)}, {done.nights} night{done.nights > 1 ? 's' : ''}</p>
			<ul class="divide-y divide-slate-100 border-t border-slate-200">
				{#each done.booking.rooms as room, i (room.confirmationCode)}
					<li class="flex justify-between gap-3 py-2">
						<span>{done.rooms[i]?.name}, {done.rooms[i]?.planName} <span class="block font-mono text-xs text-slate-500">{room.confirmationCode}</span></span>
						<span class="tabular-nums">{formatMoney(room.totalCents, done.currency)}</span>
					</li>
				{/each}
			</ul>
			<dl class="space-y-1 border-t border-slate-200 pt-3 tabular-nums">
				<div class="flex justify-between gap-3 text-base font-semibold"><dt>Total</dt><dd>{formatMoney(done.booking.totalCents, done.currency)}</dd></div>
				<div class="flex justify-between gap-3"><dt>Payment</dt><dd class="text-right">{BOOKING_PAYMENT_LABEL[done.paymentChoice]}</dd></div>
				{#if done.paymentChoice === 'BANK_TRANSFER' && done.depositCents != null}
					<div class="flex justify-between gap-3"><dt>Balance at the hotel</dt><dd>{formatMoney(done.booking.totalCents - done.depositCents, done.currency)}</dd></div>
				{/if}
			</dl>
			<a class="inline-block py-2 text-brand-700 hover:underline" href={appPath(`/book/${data.slug}/confirmation?code=${done.booking.confirmationCode}`)}>Look up this booking later</a>
		</section>
	</div>
</main>
