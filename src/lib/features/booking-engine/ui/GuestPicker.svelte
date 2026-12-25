<script lang="ts">
	let {
		rooms = $bindable(),
		adults = $bindable(),
		children = $bindable(),
		maxRooms
	}: { rooms: number; adults: number; children: number; maxRooms: number } = $props();

	let open = $state(false);
	let root = $state<HTMLElement>();
	let trigger = $state<HTMLButtonElement>();

	const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	const summary = $derived([count(adults, 'adult', 'adults'), children ? count(children, 'child', 'children') : '', count(rooms, 'room', 'rooms')].filter(Boolean).join(', '));
	const rows = $derived([
		{ label: 'Rooms', value: rooms, min: 1, max: maxRooms, set: (n: number) => (rooms = n) },
		{ label: 'Adults', value: adults, min: 1, max: 20, set: (n: number) => (adults = n) },
		{ label: 'Children', value: children, min: 0, max: 20, set: (n: number) => (children = n) }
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
<div bind:this={root} {onkeydown} class="relative">
	<button bind:this={trigger} type="button" class="w-full rounded-md border border-slate-300 px-3 py-1 text-left hover:bg-slate-50" aria-expanded={open} onclick={() => (open = !open)}>
		<span class="block text-xs text-slate-500">Guests and rooms</span>
		<span class="block text-sm font-semibold">{summary}</span>
	</button>
	{#if open}
		<div class="absolute top-full left-0 z-10 mt-1 w-full max-w-xs divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white px-4 shadow-xl">
			{#each rows as r (r.label)}
				<div class="flex items-center justify-between py-2">
					<span class="text-sm font-semibold">{r.label}</span>
					<div class="flex items-center gap-2">
						<button type="button" class="h-9 w-9 rounded-md bg-slate-100 text-lg leading-none hover:bg-slate-200 aria-disabled:cursor-not-allowed aria-disabled:text-slate-300" aria-label="Fewer {r.label.toLowerCase()}" aria-disabled={r.value <= r.min} onclick={() => r.set(Math.max(r.min, r.value - 1))}>−</button>
						<span class="w-6 text-center text-sm" aria-live="polite" aria-label="{r.value} {r.label.toLowerCase()}">{r.value}</span>
						<button type="button" class="h-9 w-9 rounded-md bg-slate-100 text-lg leading-none hover:bg-slate-200 aria-disabled:cursor-not-allowed aria-disabled:text-slate-300" aria-label="More {r.label.toLowerCase()}" aria-disabled={r.value >= r.max} onclick={() => r.set(Math.min(r.max, r.value + 1))}>+</button>
					</div>
				</div>
			{/each}
			<p class="py-2 text-xs text-slate-500">Adults and children are per room.</p>
		</div>
	{/if}
</div>
