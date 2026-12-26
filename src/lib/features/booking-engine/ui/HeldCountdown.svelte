<script lang="ts">
	import { onMount } from 'svelte';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { createBookingSession, RENEWED_MESSAGE } from '../session.svelte';
	import { loadDraft } from '../wizard';
	import HoldTimer from './HoldTimer.svelte';

	let { slug }: { slug: string } = $props();
	// svelte-ignore state_referenced_locally
	const session = createBookingSession(slug);
	let error = $state<ApiError | null>(null);

	onMount(() => {
		void hold();
		return session.leave;
	});

	/** Show the countdown of the rooms already picked. Also runs on Refresh after the hold expired. */
	async function hold() {
		const draft = loadDraft(slug);
		if (!draft.holdId || !draft.checkIn || !draft.checkOut || draft.rooms.length === 0) return;
		error = null;
		session.stop();
		const r = await session.hold(draft);
		if (r && !r.ok) error = r.error.code === 'CONFLICT' ? { ...r.error, message: 'Your rooms are no longer held. Choose them again on the hotel page.' } : r.error;
	}
</script>

<HoldTimer deadline={session.deadline} onrefresh={hold} />
{#if session.renewed}<p role="status" class="text-sm text-amber-800">{RENEWED_MESSAGE}</p>{/if}
<ErrorNote {error} />
