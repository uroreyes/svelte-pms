<!-- Alert before a room is taken out of the booking. Mount it to open it. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import type { AvailabilityOffer } from '../search-availability/contract';

	let {
		offer,
		last,
		busy,
		error,
		onremove,
		onclose
	}: { offer: AvailabilityOffer; /** The only room left in the booking. */ last: boolean; busy: boolean; error: ApiError | null; onremove: () => void; onclose: () => void } = $props();

	let dialog = $state<HTMLDialogElement>();
	onMount(() => dialog?.showModal());
</script>

<dialog bind:this={dialog} role="alertdialog" aria-labelledby="remove-title" aria-describedby="remove-text" {onclose} class="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg p-6 shadow-xl backdrop:bg-brand-700/60">
	<h2 id="remove-title" class="text-2xl break-words">Remove {offer.name}?</h2>
	<p id="remove-text" class="mt-2 text-slate-700">
		{offer.name}, {offer.plan.name} will be taken out of your booking and released for other guests.{#if last}{' '}It is your only room, so you will go back to the room list.{/if}
	</p>
	<div class="mt-3"><ErrorNote {error} /></div>
	<div class="mt-5 flex flex-wrap justify-end gap-3">
		<button type="button" class="btn-secondary" disabled={busy} onclick={() => dialog?.close()}>Keep room</button>
		<button type="button" class="btn-primary" disabled={busy} onclick={onremove}>{busy ? 'Removing…' : 'Remove room'}</button>
	</div>
</dialog>
