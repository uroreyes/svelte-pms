<!-- Payment instructions for a GCash / bank transfer booking: amount, QR, bank text and the not-confirmed note. -->
<script lang="ts">
	import { appPath } from '$lib/shared/paths';
	import { formatMoney } from '$lib/shared/domain/money';
	import { TRANSFER_CHANNEL_LABEL, type TransferChannel } from '$lib/shared/domain/enums';
	import { bankDetailRows, paymentQrPath } from '$lib/shared/domain/transfer';
	import CopyButton from './CopyButton.svelte';

	let {
		slug,
		channel,
		email,
		qrId,
		details,
		depositCents,
		currency,
		bookingCode
	}: {
		slug: string;
		channel: TransferChannel;
		/** Payment email of the hotel; '' when not configured. */
		email: string;
		qrId: string | null;
		/** Bank account text; null for GCash. */
		details: string | null;
		depositCents: number;
		currency: string;
		/** Set once the booking exists; null on the checkout page before it is placed. */
		bookingCode: string | null;
	} = $props();

	const label = $derived(TRANSFER_CHANNEL_LABEL[channel]);
	const qrSrc = $derived(qrId ? appPath(paymentQrPath(slug, qrId)) : null);
	const rows = $derived(details ? bankDetailRows(details) : []);
	/** Something to show beside the QR code; without it the code is centred. */
	const hasDetails = $derived(rows.length > 0 || bookingCode !== null);
	const mailto = $derived(
		bookingCode
			? `mailto:${email}?subject=${encodeURIComponent(`Payment for booking ${bookingCode}`)}`
			: `mailto:${email}`
	);
</script>

<section class="card @container text-sm" aria-labelledby="transfer-heading-{channel.toLowerCase()}">
	<div class="space-y-4 rounded-t-[inherit] bg-brand-700 p-5 text-white @xl:p-6">
		<h2 id="transfer-heading-{channel.toLowerCase()}" class="text-lg font-semibold">Pay by {label}</h2>
		<p class="break-words">
			<span class="block text-brand-100">Send exactly, for the whole booking</span>
			<strong class="block text-4xl font-semibold tabular-nums @xl:text-5xl">{formatMoney(depositCents, currency)}</strong>
		</p>
		{#if !bookingCode}
			<p class="text-brand-100">Press Place booking first so your room is reserved, then pay.</p>
		{/if}
	</div>

	{#if qrSrc || hasDetails}
		<div class={['grid gap-6 p-5 @xl:p-6', qrSrc && hasDetails && '@xl:grid-cols-[14rem_minmax(0,1fr)]']}>
			{#if qrSrc}
				<div class="mx-auto w-full max-w-60 space-y-3 self-start">
					<img src={qrSrc} alt="{label} QR code" class="w-full bg-white" />
					<a href={qrSrc} download class="btn-secondary min-h-11 w-full">Save QR image</a>
				</div>
			{/if}

			{#if hasDetails}
				<div class="min-w-0 divide-y divide-slate-200 self-start">
					{#each rows as row, i (i)}
						<div class="flex items-center justify-between gap-3 py-2.5 first:pt-0">
							<p class="min-w-0 break-words">
								{#if row.label}<span class="block text-slate-600">{row.label}</span>{/if}
								<span class="block text-base font-semibold tabular-nums">{row.value}</span>
							</p>
							{#if row.label}<CopyButton value={row.value} what={row.label} />{/if}
						</div>
					{/each}
					{#if bookingCode}
						<div class="flex items-center justify-between gap-3 py-2.5 first:pt-0">
							<p class="min-w-0 break-words">
								<span class="block text-slate-600">Booking code, include it in your email</span>
								<span class="block font-mono text-base font-semibold tracking-wider">{bookingCode}</span>
							</p>
							<CopyButton value={bookingCode} what="booking code" />
						</div>
					{/if}
				</div>
			{/if}
		</div>
	{/if}

	<div class="space-y-3 border-t border-slate-200 p-5 break-words @xl:p-6">
		<h3 class="text-base font-semibold">After you transfer</h3>
		<ol class="list-decimal space-y-2 pl-5 marker:text-slate-500">
			{#if email}
				<li>
					Email your payment details, including the transaction code (reference number), to
					<a href={mailto} class="text-brand-700 underline">{email}</a>.
				</li>
			{:else}
				<li>Contact the front desk with your transaction code.</li>
			{/if}
			<li>Our front desk checks the payment. Your booking is not confirmed until then.</li>
		</ol>
	</div>
</section>
