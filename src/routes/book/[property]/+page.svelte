<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { ask } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { addDays, isIsoDate } from '$lib/shared/domain/dates';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { GetBookingCalendar } from '$lib/features/booking-engine/get-calendar/contract';
	import { SearchAvailability } from '$lib/features/booking-engine/search-availability/contract';
	import { loadDraft, saveDraft, stepPath } from '$lib/features/booking-engine/wizard';

	let { data } = $props();
	// svelte-ignore state_referenced_locally
	let draft = $state(loadDraft(data.slug));
	$effect(() => saveDraft(data.slug, draft));

	/** Business date in the property timezone; undefined until loaded. */
	let today = $state<string>();
	let error = $state<ApiError | null>(null);
	let pending = $state(false);
	let left = false;

	onMount(() => {
		void ask(GetBookingCalendar, { property: data.slug }).then((r) => {
			if (r.ok) today = r.data.today;
			else error = r.error;
		});
		return () => (left = true);
	});

	async function search(e: SubmitEvent) {
		e.preventDefault();
		const { checkIn, checkOut, adults, children } = draft;
		if (!checkIn || !checkOut || pending) return;
		pending = true;
		error = null;
		const r = await ask(SearchAvailability, { property: data.slug, checkIn, checkOut, adults, children });
		if (left) return;
		if (r.ok) {
			saveDraft(data.slug, draft);
			await goto(appPath(stepPath(data.slug, 'rooms')));
		} else error = r.error;
		pending = false;
	}
</script>

<svelte:head><title>Book your stay</title></svelte:head>

<main class="mx-auto max-w-3xl p-4 sm:p-8">
	<h1 class="mb-1 text-2xl font-semibold">Book your stay</h1>
	<p class="mb-6 text-sm text-slate-500">Best rate guaranteed when booking direct.</p>

	<form onsubmit={search} class="card grid gap-3 p-4 sm:grid-cols-2">
		<div><label class="label" for="b-in">Check-in</label><input id="b-in" class="input" type="date" min={today} bind:value={draft.checkIn} required /></div>
		<div><label class="label" for="b-out">Check-out</label><input id="b-out" class="input" type="date" min={draft.checkIn && isIsoDate(draft.checkIn) ? addDays(draft.checkIn, 1) : today} bind:value={draft.checkOut} required /></div>
		<div><label class="label" for="b-a">Adults per room</label><input id="b-a" class="input" type="number" min="1" max="20" bind:value={draft.adults} required /></div>
		<div><label class="label" for="b-c">Children per room</label><input id="b-c" class="input" type="number" min="0" max="20" bind:value={draft.children} required /></div>
		<div class="sm:col-span-2"><button class="btn-primary w-full" disabled={pending}>Search</button></div>
	</form>
	<div class="mt-4"><ErrorNote {error} /></div>
</main>
