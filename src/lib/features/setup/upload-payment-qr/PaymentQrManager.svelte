<script lang="ts">
	import { TRANSFER_CHANNEL_LABEL, TRANSFER_CHANNELS, type TransferChannel } from '$lib/shared/domain/enums';
	import { paymentQrPath } from '$lib/shared/domain/transfer';
	import { appPath } from '$lib/shared/paths';
	import { createAction } from '$lib/shared/ui/action.svelte';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { DeletePaymentQr } from '../delete-payment-qr/contract';
	import { toUploadJpeg } from '../upload-photo/resize';
	import { UploadPaymentQr } from './contract';

	let { slug, qrs }: { slug: string; qrs: Record<TransferChannel, string | null> } = $props();
	const SETUP = ['app:setup'];
	const upload = createAction(UploadPaymentQr, { invalidates: SETUP });
	const remove = createAction(DeletePaymentQr, { invalidates: SETUP });
	let processing = $state<TransferChannel | null>(null);
	let fileError = $state('');
	const busy = $derived(processing !== null || upload.pending || remove.pending);

	async function pick(channel: TransferChannel, e: Event & { currentTarget: HTMLInputElement }) {
		const input = e.currentTarget;
		const file = input.files?.[0];
		if (!file) return;
		fileError = '';
		upload.clear();
		remove.clear();
		processing = channel;
		try {
			let imageData: string;
			try {
				imageData = await toUploadJpeg(file);
			} catch {
				fileError = `${file.name} could not be read or made small enough. Use a JPEG, PNG or WebP image.`;
				return;
			}
			await upload.run({ channel, imageData });
		} finally {
			processing = null;
			// Lets the same file be picked again after a failure.
			input.value = '';
		}
	}

	async function del(channel: TransferChannel) {
		const label = TRANSFER_CHANNEL_LABEL[channel];
		if (!confirm(`Remove the ${label} QR code? Guests will no longer see it on the booking page.`)) return;
		fileError = '';
		upload.clear();
		remove.clear();
		await remove.run({ channel });
	}
</script>

<div class="space-y-4">
	<p class="text-xs text-slate-500">
		Upload the QR codes guests scan to pay. Images are re-encoded to fit 360 KB, so check that the preview still scans before you rely on it.
	</p>
	{#each TRANSFER_CHANNELS as channel (channel)}
		{@const qrId = qrs[channel]}
		{@const label = TRANSFER_CHANNEL_LABEL[channel]}
		<div class="flex flex-wrap items-start gap-4">
			<div class="shrink-0">
				<p class="mb-1 text-sm font-medium text-slate-700">{label} QR</p>
				{#if qrId}
					<img src={appPath(paymentQrPath(slug, qrId))} alt="{label} QR code" class="h-40 w-40 rounded bg-white object-contain ring-1 ring-slate-200" />
				{:else}
					<div class="flex h-40 w-40 items-center justify-center rounded bg-slate-100 text-xs text-slate-500">No QR uploaded</div>
				{/if}
			</div>
			<div class="min-w-0 flex-1 space-y-2">
				<label class="block">
					<span class="label">Upload {label} QR</span>
					<input class="input" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onchange={(e) => pick(channel, e)} />
				</label>
				{#if processing === channel}<p role="status" class="text-xs text-slate-600">Preparing image…</p>{/if}
				{#if qrId}
					<button type="button" class="text-xs text-rose-700 hover:underline disabled:opacity-40" disabled={busy} onclick={() => del(channel)}>
						Remove {label} QR
					</button>
				{/if}
			</div>
		</div>
	{/each}
	{#if fileError}<div role="alert" class="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{fileError}</div>{/if}
	<ErrorNote error={upload.error ?? remove.error} />
</div>
