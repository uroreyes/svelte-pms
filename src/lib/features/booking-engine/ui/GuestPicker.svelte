<script lang="ts">
	import { guestLimits, limitText, occupancyProblem, type OccupancyLimits } from '$lib/shared/domain/occupancy';
	import { partyText } from '../room';
	import Icon from './Icon.svelte';

	let {
		rooms = $bindable(),
		adults = $bindable(),
		children = $bindable(),
		maxRooms,
		limits,
		dark = false
	}: { rooms: number; adults: number; children: number; maxRooms: number; /** Per room. */ limits: OccupancyLimits; /** On the green stay bar. */ dark?: boolean } = $props();

	let open = $state(false);
	let root = $state<HTMLElement>();
	let trigger = $state<HTMLButtonElement>();

	const summary = $derived(partyText(adults, children, rooms));
	const highest = $derived(guestLimits(limits, { adults, children }));
	const problem = $derived(occupancyProblem(limits, { adults, children }));
	const rows = $derived([
		{ label: 'Rooms', value: rooms, min: 1, max: maxRooms, set: (n: number) => (rooms = n) },
		{ label: 'Adults', value: adults, min: 1, max: highest.adults, set: (n: number) => (adults = n) },
		{ label: 'Children', value: children, min: 0, max: highest.children, set: (n: number) => (children = n) }
	]);

	/** Escape closes the panel first, not the dialog around it. */
	function onkeydown(e: KeyboardEvent) {
		if (!open || e.key !== 'Escape') return;
		e.preventDefault();
		open = false;
		trigger?.focus();
	}
</script>

<svelte:window onpointerdown={(e) => (open &&= root?.contains(e.target as Node) ?? false)} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={root} {onkeydown}>
	<div class="relative">
		<button bind:this={trigger} type="button" class="flex w-full items-center gap-3 rounded px-3 text-left {dark ? 'min-h-14 py-2 hover:bg-white/10' : 'border border-slate-300 py-1 hover:bg-slate-50'}" aria-expanded={open} onclick={() => (open = !open)}>
			{#if dark}<Icon name="guests" class="size-6 shrink-0 text-(--sand)" />{/if}
			<span class="min-w-0">
				<span class="block text-xs {dark ? 'text-brand-100' : 'text-slate-500'}">Guests and rooms</span>
				<span class="block font-semibold {dark ? '' : 'text-sm'}">{summary}</span>
			</span>
		</button>
		{#if open}
			<div class="absolute top-full left-0 z-10 mt-1 w-full max-w-xs divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white px-4 text-slate-900 shadow-xl">
				{#each rows as r (r.label)}
					<div class="flex items-center justify-between py-2">
						<span class="text-sm font-semibold">{r.label}</span>
						<div class="flex items-center gap-2">
							<button type="button" class="h-9 w-9 rounded-md bg-slate-100 text-lg leading-none hover:bg-slate-200 aria-disabled:cursor-not-allowed aria-disabled:text-slate-300" aria-label="Fewer {r.label.toLowerCase()}" aria-disabled={r.value <= r.min} onclick={() => r.set(Math.max(r.min, r.value - 1))}>−</button>
							<span class="w-6 text-center text-sm" aria-live="polite" aria-label="{r.value} {r.label.toLowerCase()}">{r.value}</span>
							<button type="button" class="h-9 w-9 rounded-md bg-slate-100 text-lg leading-none hover:bg-slate-200 aria-disabled:cursor-not-allowed aria-disabled:text-slate-300" aria-label="More {r.label.toLowerCase()}" aria-disabled={r.value >= r.max} onclick={() => r.value < r.max && r.set(r.value + 1)}>+</button>
						</div>
					</div>
				{/each}
				<p class="py-2 text-xs text-slate-500" aria-live="polite">{#if adults + children === limits.maxOccupancy}<b class="text-slate-900">Guest limit reached.</b>{' '}{/if}{limitText(limits)}</p>
			</div>
		{/if}
	</div>
	{#if problem}<p role="alert" class="mt-1 text-sm {dark ? 'px-3 font-semibold text-(--sand)' : 'text-rose-700'}">{problem}</p>{/if}
</div>
