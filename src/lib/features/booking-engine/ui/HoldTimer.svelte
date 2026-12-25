<script lang="ts">
	import { formatCountdown } from '../wizard';

	let {
		deadline,
		onrefresh
	}: {
		/** Date.now()-based ms; null = no hold (renders nothing). */
		deadline: number | null;
		onrefresh: () => void | Promise<void>;
	} = $props();

	let now = $state(Date.now());
	let dialog: HTMLDialogElement | undefined = $state();
	let refreshButton: HTMLButtonElement | undefined = $state();
	let refreshing = $state(false);

	const remaining = $derived(deadline === null ? null : Math.ceil((deadline - now) / 1000));
	const expired = $derived(remaining !== null && remaining <= 0);

	$effect(() => {
		if (deadline === null) return;
		now = Date.now();
		const id = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(id);
	});

	$effect(() => {
		if (!dialog) return;
		if (expired && !dialog.open) {
			dialog.showModal();
			refreshButton?.focus();
		} else if (!expired && dialog.open) {
			dialog.close();
		}
	});

	async function refresh() {
		refreshing = true;
		try {
			await onrefresh();
		} finally {
			refreshing = false;
		}
	}
</script>

{#if deadline !== null}
	<p role="timer" class="text-sm text-slate-700">Rooms held for {formatCountdown(remaining ?? 0)}</p>

	<!-- Escape is ignored: Chrome closes on Escape even after preventDefault on cancel, so reopen while expired. -->
	<dialog
		bind:this={dialog}
		role="alertdialog"
		aria-labelledby="hold-expired-text"
		class="m-auto w-[min(40rem,calc(100vw-2rem))] rounded-2xl p-6 shadow-xl backdrop:bg-slate-900/60"
		oncancel={(e) => e.preventDefault()}
		onclose={() => {
			if (expired) dialog?.showModal();
		}}
	>
		<p id="hold-expired-text" class="text-base leading-relaxed text-slate-800">
			Session expired. Refresh the page to continue. Don't worry, we'll save any information you've filled out.
		</p>
		<div class="mt-6 flex justify-end">
			<button bind:this={refreshButton} type="button" class="btn-primary min-w-18 justify-center" disabled={refreshing} onclick={refresh}>OK</button>
		</div>
	</dialog>
{/if}
