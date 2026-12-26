<script lang="ts">
	import { onMount } from 'svelte';
	import AuthPanels from './AuthPanels.svelte';

	let {
		slug,
		hotelName,
		mailEnabled,
		onlogin,
		onclose
	}: {
		slug: string;
		hotelName: string;
		mailEnabled: boolean;
		onlogin: () => void | Promise<void>;
		onclose: () => void;
	} = $props();

	let dialog = $state<HTMLDialogElement>();
	onMount(() => dialog?.showModal());
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="login-title" class="m-auto w-[min(27rem,calc(100vw-2rem))] rounded-2xl p-6 shadow-xl backdrop:bg-slate-900/60 sm:p-8">
	<div class="flex items-start justify-between gap-3">
		<p class="font-semibold text-brand-700">{hotelName}</p>
		<button type="button" class="-mt-2 -mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-xl text-slate-500 hover:bg-slate-100" aria-label="Close" onclick={() => dialog?.close()}>✕</button>
	</div>
	<div class="mt-1">
		<AuthPanels {slug} {mailEnabled} titleTag="h2" onsuccess={onlogin} />
	</div>
</dialog>
