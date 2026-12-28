<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate, invalidate } from '$app/navigation';
	import { navigating } from '$app/state';
	import { ask } from '$lib/shared/cqrs/client';
	import { GetPendingPayments } from './contract';

	const POLL_MS = 30_000;

	let count = $state(0);
	// Plain flags: they never render, only drive the comparison below.
	let answered = false;
	let stored = { count: 0, latestBookedAt: null as string | null };

	async function poll() {
		const result = await ask(GetPendingPayments, {});
		if (!result.ok) return;
		// Mid-navigation: keep the stored values so the next poll retries the invalidate.
		if (navigating.to !== null) return;

		const { count: next, latestBookedAt: latest } = result.data;
		const changed = answered && (next !== stored.count || latest !== stored.latestBookedAt);
		answered = true;
		stored = { count: next, latestBookedAt: latest };
		count = next;
		if (changed) await invalidate('app:ops');
	}

	afterNavigate(() => {
		void poll();
	});

	onMount(() => {
		const id = setInterval(() => void poll(), POLL_MS);
		return () => clearInterval(id);
	});

	const label = $derived(count > 9 ? '9+' : String(count));
	const text = $derived(`${count} ${count === 1 ? 'booking' : 'bookings'} awaiting payment`);
</script>

{#if count > 0}
	<span
		class="pointer-events-none absolute top-1 -right-2 grid h-4 min-w-4 place-items-center rounded-full bg-amber-400 px-1 text-[10px] leading-none font-semibold text-slate-900"
		title={text}
	>
		<span aria-hidden="true">{label}</span>
		<span class="sr-only">{text}</span>
	</span>
{/if}
