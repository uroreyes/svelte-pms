<!-- One date on the green stay bar: a plain month calendar, no prices. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { addDays, dayOfWeek, DOW_SHORT, expandRange, formatDate, monthBounds, type IsoDate } from '$lib/shared/domain/dates';
	import Icon from './Icon.svelte';

	let {
		label,
		value,
		min,
		max,
		onpick,
		alignEnd = false
	}: {
		label: string;
		value: IsoDate;
		/** First and last date that can be picked. */
		min: IsoDate;
		max: IsoDate;
		onpick: (date: IsoDate) => void;
		/** In the right-hand column on phones: open towards the left. */
		alignEnd?: boolean;
	} = $props();

	let open = $state(false);
	/** Visible month, `YYYY-MM`. */
	let month = $state('');
	let root = $state<HTMLElement>();
	let trigger = $state<HTMLButtonElement>();
	let panel = $state<HTMLElement>();
	const uid = $props.id();

	const bounds = $derived(month ? monthBounds(month) : null);

	async function toggle() {
		open = !open;
		if (!open) return;
		month = value.slice(0, 7);
		await tick();
		panel?.scrollIntoView({ block: 'nearest' });
		panel?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
	}

	function close() {
		open = false;
		trigger?.focus();
	}

	function pick(date: IsoDate) {
		onpick(date);
		close();
	}

	function onkeydown(e: KeyboardEvent) {
		if (!open || e.key !== 'Escape') return;
		e.preventDefault();
		close();
	}

	const arrow = 'grid size-10 place-items-center rounded-full text-xl hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent';
</script>

<svelte:window onpointerdown={(e) => (open &&= root?.contains(e.target as Node) ?? false)} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={root} {onkeydown} class="relative min-w-0">
	<button bind:this={trigger} type="button" class="flex min-h-14 w-full items-center gap-3 rounded px-3 py-2 text-left hover:bg-white/10" aria-haspopup="dialog" aria-expanded={open} onclick={toggle}>
		<Icon name="calendar" class="size-6 shrink-0 text-(--sand)" />
		<span class="min-w-0"><span class="block text-xs text-brand-100">{label}</span><span class="block font-semibold">{formatDate(value)}</span></span>
	</button>
	{#if open && bounds}
		<div bind:this={panel} role="dialog" aria-label="{label} date" class={['absolute top-full z-20 mt-1 w-[min(20rem,calc(100vw-1.5rem))] scroll-my-4 rounded-lg border border-slate-200 bg-white p-3 text-slate-900 shadow-xl', alignEnd ? 'right-0 lg:right-auto lg:left-0' : 'left-0']}>
			<div class="flex items-center justify-between">
				<button type="button" class={arrow} aria-label="Previous month" disabled={bounds.from <= min} onclick={() => (month = addDays(bounds.from, -1).slice(0, 7))}>‹</button>
				<p id="{uid}-month" class="font-semibold" aria-live="polite">{formatDate(bounds.from, { month: 'long', year: 'numeric' })}</p>
				<button type="button" class={arrow} aria-label="Next month" disabled={bounds.to >= max} onclick={() => (month = addDays(bounds.to, 1).slice(0, 7))}>›</button>
			</div>
			<div role="group" aria-labelledby="{uid}-month" class="mt-1 grid grid-cols-7 gap-0.5 text-center">
				{#each DOW_SHORT as dow (dow)}<span class="py-1 text-xs text-slate-500" aria-hidden="true">{dow}</span>{/each}
				{#each { length: dayOfWeek(bounds.from) } as _}<span></span>{/each}
				{#each expandRange(bounds.from, bounds.to) as date (date)}
					<button
						type="button"
						class={['h-10 rounded disabled:cursor-not-allowed disabled:text-slate-300', date === value ? 'bg-brand-600 font-semibold text-white' : 'enabled:hover:bg-slate-100']}
						aria-label={formatDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
						aria-pressed={date === value}
						disabled={date < min || date > max}
						onclick={() => pick(date)}>{Number(date.slice(8))}</button
					>
				{/each}
			</div>
		</div>
	{/if}
</div>
