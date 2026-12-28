<!-- Payment instructions for a GCash / bank transfer booking: amount, QR, bank text and the not-confirmed note. -->
<script lang="ts">
	import { appPath } from '$lib/shared/paths';
	import { formatMoney } from '$lib/shared/domain/money';
	import { TRANSFER_CHANNEL_LABEL, type TransferChannel } from '$lib/shared/domain/enums';
	import { paymentQrPath } from '$lib/shared/domain/transfer';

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
	const mailto = $derived(
		bookingCode
			? `mailto:${email}?subject=${encodeURIComponent(`Payment for booking ${bookingCode}`)}`
			: `mailto:${email}`
	);
</script>

<section class="card space-y-4 p-5 text-sm" aria-labelledby="transfer-heading-{channel.toLowerCase()}">
	<div>
		<h2 id="transfer-heading-{channel.toLowerCase()}" class="text-lg font-semibold">Pay by {label}</h2>
		<p class="mt-1 break-words">
			Amount: <strong class="tabular-nums">{formatMoney(depositCents, currency)}</strong>
			<span class="text-slate-600">for the whole booking</span>
		</p>
	</div>

	{#if qrSrc}
		<div class="space-y-2">
			<img src={qrSrc} alt="{label} QR code" class="mx-auto w-full max-w-xs rounded-lg border border-slate-200 bg-white" />
			<p class="text-center">
				<a href={qrSrc} download class="underline">Save QR image</a>
			</p>
		</div>
	{/if}

	{#if details}
		<pre class="whitespace-pre-line break-words rounded-lg bg-slate-50 p-3 font-sans">{details}</pre>
	{/if}

	<div class="space-y-2 break-words">
		{#if email}
			<p>
				After a successful transfer, email your payment details, including the transaction code (reference number), to
				<a href={mailto} class="break-all underline">{email}</a>. Your booking is not confirmed until our front desk checks the payment.
			</p>
		{:else}
			<p>
				After a successful transfer, contact the front desk with your transaction code. Your booking is not confirmed until our front
				desk checks the payment.
			</p>
		{/if}

		{#if bookingCode}
			<p>Include booking code <strong class="break-all">{bookingCode}</strong>.</p>
		{:else}
			<p class="text-slate-600">Press Place booking first so your room is reserved, then pay.</p>
		{/if}
	</div>
</section>
