<!-- A booking with what is left to pay: shown right after booking and again from "Payment instructions". -->
<script lang="ts" module>
	export const paymentTitle = (transfer: boolean) => (transfer ? 'One step left: send your payment' : 'Booking confirmed');
	export const paymentText = (transfer: boolean, guestName: string) => `${transfer ? 'Booking received, awaiting payment confirmation. ' : ''}Thank you, ${guestName}.`;
</script>

<script lang="ts">
	import { formatDate } from '$lib/shared/domain/dates';
	import { BOOKING_PAYMENT_LABEL, type BookingPaymentChoice, type TransferChannel } from '$lib/shared/domain/enums';
	import { formatMoney, type NightRate } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';
	import PriceBreakdown from '$lib/shared/ui/PriceBreakdown.svelte';
	import TransferInstructions from './TransferInstructions.svelte';

	let {
		slug,
		titleTag = 'h1',
		guestName,
		bookingCode,
		checkIn,
		checkOut,
		nights,
		rooms,
		totalCents,
		currency,
		paymentChoice,
		depositCents,
		transfer,
		lookupLink = false,
		heading = true
	}: {
		slug: string;
		/** 'h2' when the page already has its own title. */
		titleTag?: 'h1' | 'h2';
		guestName: string;
		bookingCode: string;
		checkIn: string;
		checkOut: string;
		nights: number;
		rooms: { code: string; name: string | undefined; planName: string | undefined; totalCents: number; nights?: NightRate[] }[];
		totalCents: number;
		currency: string;
		paymentChoice: BookingPaymentChoice;
		depositCents: number | null;
		/** Null when nothing is to be transferred. */
		transfer: { channel: TransferChannel; email: string; qrId: string | null; details: string | null } | null;
		lookupLink?: boolean;
		/** False when the page shows `paymentTitle` itself. */
		heading?: boolean;
	} = $props();
</script>

<div class="@container">
	{#if heading}<header class="mb-6 space-y-1">
		<svelte:element this={titleTag} class="font-['Newsreader_Variable',Georgia,serif] text-3xl font-medium sm:text-4xl">{paymentTitle(transfer !== null)}</svelte:element>
		<p class={transfer ? 'text-amber-800' : 'text-slate-600'}>
			{paymentText(transfer !== null, guestName)}
		</p>
	</header>{/if}

	<div class={['grid items-start gap-6', transfer && '@3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]']}>
		{#if transfer}
			<TransferInstructions {slug} {...transfer} depositCents={depositCents ?? 0} {currency} {bookingCode} />
		{/if}

		<section class={['card space-y-4 p-5 text-sm sm:p-6', !transfer && 'w-full max-w-xl']} aria-label="Your stay">
			<h2 class="text-lg font-semibold">Your stay</h2>
			<div>
				<p class="text-slate-600">Booking code</p>
				<p class="font-mono text-2xl font-bold tracking-widest break-all">{bookingCode}</p>
			</div>
			<p>{formatDate(checkIn)} to {formatDate(checkOut)}, {nights} night{nights > 1 ? 's' : ''}</p>
			<ul class="divide-y divide-slate-100 border-t border-slate-200">
				{#each rooms as room (room.code)}
					<li class="space-y-2 py-2">
						<div class="flex justify-between gap-3">
							<span>{room.name}, {room.planName} <span class="block font-mono text-xs text-slate-500">{room.code}</span></span>
							{#if !room.nights?.length}<span class="tabular-nums">{formatMoney(room.totalCents, currency)}</span>{/if}
						</div>
						{#if room.nights?.length}<PriceBreakdown nights={room.nights} totalCents={room.totalCents} {currency} totalLabel="Room total" />{/if}
					</li>
				{/each}
			</ul>
			<dl class="space-y-1 border-t border-slate-200 pt-3 tabular-nums">
				<div class="flex justify-between gap-3 text-base font-semibold"><dt>Total</dt><dd>{formatMoney(totalCents, currency)}</dd></div>
				<div class="flex justify-between gap-3"><dt>Payment</dt><dd class="text-right">{BOOKING_PAYMENT_LABEL[paymentChoice]}</dd></div>
				{#if paymentChoice === 'BANK_TRANSFER' && depositCents != null}
					<div class="flex justify-between gap-3"><dt>Balance at the hotel</dt><dd>{formatMoney(totalCents - depositCents, currency)}</dd></div>
				{/if}
			</dl>
			{#if lookupLink}
				<a class="inline-block py-2 text-brand-700 hover:underline" href={appPath(`/book/${slug}/confirmation?code=${bookingCode}`)}>Look up this booking later</a>
			{/if}
		</section>
	</div>
</div>
