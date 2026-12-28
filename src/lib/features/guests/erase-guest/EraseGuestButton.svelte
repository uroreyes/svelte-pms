<script lang="ts">
	import { ask } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { formatDate } from '$lib/shared/domain/dates';
	import { createAction } from '$lib/shared/ui/action.svelte';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import StatusBadge from '$lib/shared/ui/StatusBadge.svelte';
	import { GetErasePreview, type ErasePreviewView } from '../get-erase-preview/contract';
	import { EraseGuest } from './contract';

	let { reservationId, name }: { reservationId: string; name: string } = $props();

	const erase = createAction(EraseGuest, { invalidates: ['app:reservation', 'app:folio'] });
	let open = $state(false);
	let loading = $state(false);
	let preview = $state<ErasePreviewView | null>(null);
	let previewError = $state<ApiError | null>(null);

	let dialog = $state<HTMLDialogElement>();
	$effect(() => dialog?.showModal());

	const differs = (guestName: string) => guestName.toLowerCase() !== name.toLowerCase();
	const anyDiffers = $derived(preview ? preview.stays.some((s) => differs(s.guestName)) : false);
	const BLOCKED_TEXT = {
		LIVE_STAY: 'This guest has a current or upcoming stay. Check out or cancel it first.',
		OPEN_BALANCE: 'This guest has an open folio balance. Settle it first.'
	} as const;

	/** Every click shows a fresh preview of exactly what would be erased. */
	function openPreview() {
		open = true;
		erase.clear();
		return loadPreview();
	}

	async function loadPreview() {
		loading = true;
		preview = null;
		previewError = null;
		const r = await ask(GetErasePreview, { reservationId });
		loading = false;
		if (r.ok) preview = r.data;
		else previewError = r.error;
	}

	function close() {
		open = false;
		preview = null;
		previewError = null;
	}

	async function eraseNow() {
		if (!preview || preview.blocked) return;
		const done = await erase.run({ reservationId, guestIds: preview.guestIds, accountIds: preview.accountIds });
		if (done) dialog?.close();
		// The list changed: show the new one, keep the error, and wait for another click.
		else if (erase.error?.code === 'CONFLICT') await loadPreview();
	}
</script>

<button class="btn-danger" disabled={loading} onclick={openPreview}>Erase guest data</button>

{#if !open && erase.error}
	<div class="basis-full"><ErrorNote error={erase.error} /></div>
{/if}

{#if open}
	<!-- A browser may force-close on a repeated Escape despite oncancel, so reopen while erasing. -->
	<dialog
		bind:this={dialog}
		oncancel={(e) => erase.pending && e.preventDefault()}
		onclose={() => (erase.pending ? dialog?.showModal() : close())}
		aria-labelledby="erase-guest-title"
		class="card m-auto max-h-[85vh] w-[min(32rem,calc(100vw-2rem))] p-0 backdrop:bg-slate-900/40"
	>
		<div class="flex max-h-[calc(85vh-2px)] flex-col">
			<header class="border-b border-slate-200 p-4">
				<h2 id="erase-guest-title" class="font-semibold">Erase personal data for {name}</h2>
			</header>

			<div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
				{#if loading}
					<p class="text-slate-500">Loading the list…</p>
				{:else if previewError}
					<ErrorNote error={previewError} />
				{:else if preview}
					<section>
						<div class="label">Stays to erase</div>
						<ul class="divide-y divide-slate-200 rounded-md border border-slate-200">
							{#each preview.stays as s, i (i)}
								<li class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
									<div>
										<div class="font-medium {differs(s.guestName) ? 'text-amber-800' : ''}">
											{s.guestName}
											{#if differs(s.guestName)}<span class="ml-1 rounded bg-amber-100 px-1 text-xs text-amber-800">different name</span>{/if}
										</div>
										<div class="text-xs text-slate-500">{s.confirmationCode} · {formatDate(s.checkIn)} → {formatDate(s.checkOut)}</div>
									</div>
									<StatusBadge status={s.status} />
								</li>
							{/each}
						</ul>
						{#if anyDiffers}
							<p class="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">Some names differ. Check that these are the same person.</p>
						{/if}
					</section>

					{#if preview.accountIds.length > 0}
						<p>Their online account will be deleted.</p>
					{/if}

					{#if preview.otherAccountStays.length > 0}
						<section>
							<p>Other stays booked with this account are not erased. They only lose their link to the account.</p>
							<ul class="mt-2 divide-y divide-slate-200 rounded-md border border-slate-200">
								{#each preview.otherAccountStays as s, i (i)}
									<li class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
										<div class="text-xs text-slate-500">{s.confirmationCode} · {formatDate(s.checkIn)} → {formatDate(s.checkOut)}</div>
										<StatusBadge status={s.status} />
									</li>
								{/each}
							</ul>
						</section>
					{/if}

					{#if preview.keptAccount}
						<p>An online account under a different email booked some of these stays. That account is kept.</p>
					{/if}

					{#if preview.blocked}
						<p class="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">{BLOCKED_TEXT[preview.blocked]}</p>
					{/if}

					<p class="font-semibold text-rose-700">This cannot be undone.</p>
				{/if}

				<ErrorNote error={erase.error} />
			</div>

			<footer class="flex justify-end gap-2 border-t border-slate-200 p-4">
				<button class="btn-secondary" onclick={() => dialog?.close()} disabled={erase.pending}>Cancel</button>
				<button class="btn-danger" disabled={!preview || preview.blocked !== null || erase.pending} onclick={eraseNow}>Erase</button>
			</footer>
		</div>
	</dialog>
{/if}
