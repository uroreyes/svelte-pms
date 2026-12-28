<script lang="ts">
	import { TRANSFER_CHANNEL_LABEL, type TransferChannel } from '$lib/shared/domain/enums';
	import { formatMoney } from '$lib/shared/domain/money';
	import { createAction } from '$lib/shared/ui/action.svelte';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import MoneyInput from '$lib/shared/ui/MoneyInput.svelte';
	import { RejectTransfer } from '../reject-transfer/contract';
	import { ConfirmTransfer } from './contract';

	let {
		reservationId,
		channel,
		depositDueCents,
		totalCents,
		rooms,
		currency,
		canConfirm,
		canReject
	}: {
		reservationId: string;
		channel: TransferChannel | null;
		depositDueCents: number;
		totalCents: number;
		rooms: number;
		currency: string;
		canConfirm: boolean;
		canReject: boolean;
	} = $props();

	const invalidates = ['app:reservation', 'app:folio'];
	const confirmTransfer = createAction(ConfirmTransfer, { invalidates });
	const rejectTransfer = createAction(RejectTransfer, { invalidates });

	let referenceNo = $state('');
	// svelte-ignore state_referenced_locally
	let amountCents = $state<number | null>(depositDueCents);

	const money = (c: number) => formatMoney(c, currency);
	const allRooms = $derived(rooms > 1 ? ` (all ${rooms} rooms)` : '');
	const busy = $derived(confirmTransfer.pending || rejectTransfer.pending);
	const canSubmit = $derived(referenceNo.trim() !== '' && amountCents !== null && amountCents > 0);
	const belowDeposit = $derived(amountCents !== null && amountCents < depositDueCents);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!canSubmit || amountCents === null) return;
		rejectTransfer.clear();
		await confirmTransfer.run({ reservationId, amountCents, referenceNo });
	}

	async function reject() {
		if (!confirm(`Reject this booking${allRooms} and release the inventory?`)) return;
		confirmTransfer.clear();
		await rejectTransfer.run({ reservationId });
	}
</script>

<section class="card space-y-3 p-4">
	<h2 class="font-semibold">Awaiting transfer payment</h2>
	<p class="text-sm text-slate-500">
		{channel ? TRANSFER_CHANNEL_LABEL[channel] : 'Transfer'} · deposit due {money(depositDueCents)} · booking total {money(totalCents)}
	</p>
	<ErrorNote error={confirmTransfer.error ?? rejectTransfer.error} />

	{#if canConfirm}
		<form class="space-y-3" onsubmit={submit}>
			<div>
				<label class="label" for="transfer-reference">Transaction code</label>
				<input id="transfer-reference" class="input" bind:value={referenceNo} required maxlength="80" autocomplete="off" />
			</div>
			<div>
				<label class="label" for="transfer-amount">Amount received</label>
				<MoneyInput id="transfer-amount" bind:cents={amountCents} required />
				{#if belowDeposit}
					<p class="mt-1 text-xs text-amber-700">Below the deposit of {money(depositDueCents)}.</p>
				{/if}
			</div>
			<button type="submit" class="btn-primary w-full" disabled={busy || !canSubmit}>Confirm payment &amp; booking{allRooms}</button>
		</form>
	{/if}

	{#if canReject}
		<button type="button" class="btn-danger w-full" disabled={busy} onclick={reject}>Reject booking{allRooms}</button>
	{/if}
</section>
