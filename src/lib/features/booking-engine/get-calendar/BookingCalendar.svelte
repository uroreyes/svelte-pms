<script lang="ts">
	import { untrack } from 'svelte';
	import { ask } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { addDays, dayOfWeek, diffDays, DOW_SHORT, expandRange, formatDate, monthBounds } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import { pickDate } from '$lib/shared/domain/stay-range';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { CALENDAR_MAX_AHEAD_DAYS, GetBookingCalendar, type CalendarDay } from './contract';

	let {
		slug,
		roomTypeId,
		rate,
		party,
		holdId,
		checkIn = $bindable(),
		checkOut = $bindable()
	}: { slug: string; roomTypeId?: string; /** Show this rate only; otherwise the lowest. */ rate?: { id: string | null; name: string }; /** Per room; changes the price when extra guests pay. */ party?: { adults: number; children: number }; holdId?: string; checkIn: string | null; checkOut: string | null } = $props();

	/** Server's business date and currency; null until the first response. */
	let info = $state<{ today: string; currency: string } | null>(null);
	/** First visible month, `YYYY-MM`; opens on the chosen check-in. */
	// svelte-ignore state_referenced_locally
	let month = $state<string | null>(checkIn?.slice(0, 7) ?? null);
	let cache = $state.raw(new Map<string, CalendarDay>());
	let error = $state<ApiError | null>(null);
	/** Requests in flight: quick month clicks can overlap. */
	let loading = $state(0);

	const nextOf = (m: string) => addDays(monthBounds(m).to, 1).slice(0, 7);
	const prevOf = (m: string) => addDays(`${m}-01`, -1).slice(0, 7);
	const nights = (n: number) => `${n} night${n > 1 ? 's' : ''}`;
	const shortPrice = (cents: number) =>
		new Intl.NumberFormat('en-US', { style: 'currency', currency: info?.currency ?? 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(cents / 100);

	/** What the cached prices are for. */
	const priceKey = $derived([roomTypeId, rate?.id, party?.adults, party?.children].join());
	let cachedKey = '';

	async function load() {
		const key = priceKey;
		error = null;
		loading++;
		const r = await ask(GetBookingCalendar, { property: slug, roomTypeId, ratePlanId: rate?.id ?? undefined, ...party, holdId, from: month ? `${month}-01` : undefined });
		loading--;
		if (key !== priceKey) return; // the guest changed the party while waiting
		if (!r.ok) {
			error = r.error;
			return;
		}
		info = { today: r.data.today, currency: r.data.currency };
		month ??= r.data.today.slice(0, 7);
		cache = new Map([...(key === cachedKey ? cache : []), ...r.data.days.map((d) => [d.date, d] as const)]);
		cachedKey = key;
	}

	$effect(() => {
		void priceKey;
		// Short wait, so quick clicks on the guest picker send one request.
		const timer = setTimeout(() => untrack(load), untrack(() => info) ? 250 : 0);
		return () => clearTimeout(timer);
	});

	function show(m: string) {
		month = m;
		void load();
	}

	function select(date: string) {
		const next = pickDate(cache, { checkIn, checkOut }, date);
		if (next) ({ checkIn, checkOut } = next);
	}

	function cell(date: string) {
		const day = cache.get(date);
		const past = info !== null && date < info.today;
		const next = pickDate(cache, { checkIn, checkOut }, date);
		const selected = date === checkIn || date === checkOut;
		const between = checkIn !== null && checkOut !== null && date > checkIn && date < checkOut;
		const full = !past && day !== undefined && !day.open;
		const checkOutOnly = full && checkIn !== null && checkOut === null && next !== null;
		let label = formatDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
		if (checkOutOnly) label += ', fully booked, available as check-out';
		else if (full) label += ', fully booked';
		else if (!past && day?.fromCents != null) {
			label += `, ${formatMoney(day.fromCents, info?.currency)}`;
			if (day.minLos !== null && day.minLos > 1) label += `, minimum ${nights(day.minLos)}`;
		}
		return { day, past, selected, between, full, strike: full && !checkOutOnly && date !== checkOut, label, disabled: past || (next === null && !selected) };
	}
</script>

<div role="group" aria-label="Stay dates" class="space-y-2" aria-busy={loading > 0}>
	<!-- Always takes its space, so nothing moves when it appears. -->
	<div class="h-1 overflow-hidden rounded-full {loading ? 'bg-brand-100' : ''}" role={loading ? 'progressbar' : undefined} aria-label={loading ? 'Loading dates' : undefined}>
		{#if loading}<div class="bar h-full w-1/3 rounded-full bg-brand-600"></div>{/if}
	</div>
	<ErrorNote {error} />
	{#if error}<button type="button" class="btn-secondary" onclick={load}>Retry</button>{/if}

	{#if info && month}
		{@const current = month}
		<div class="relative">
			<button type="button" class="btn-secondary absolute top-0 left-0 h-8 w-8 justify-center p-0" aria-label="Previous month" disabled={current <= info.today.slice(0, 7)} onclick={() => show(prevOf(current))}>‹</button>
			<button type="button" class="btn-secondary absolute top-0 right-0 h-8 w-8 justify-center p-0" aria-label="Next month" disabled={`${nextOf(current)}-01` > addDays(info.today, CALENDAR_MAX_AHEAD_DAYS)} onclick={() => show(nextOf(current))}>›</button>

		<div class="grid gap-4 transition-opacity sm:grid-cols-2 {loading ? 'opacity-60' : ''}">
			{#each [current, nextOf(current)] as m, i (m)}
				{@const bounds = monthBounds(m)}
				<div class={i === 1 ? 'hidden sm:block' : ''}>
					<h2 class="mb-1 text-center text-sm leading-8 font-semibold">{formatDate(bounds.from, { month: 'long', year: 'numeric' })}</h2>
					<div class="grid grid-cols-7 gap-0.5 text-center">
						{#each DOW_SHORT as dow (dow)}<span class="text-xs text-slate-500" aria-hidden="true">{dow}</span>{/each}
						{#each { length: dayOfWeek(bounds.from) } as _}<span></span>{/each}
						{#each expandRange(bounds.from, bounds.to) as date (date)}
							{@const c = cell(date)}
							<button
								type="button"
								class="flex min-h-10 min-w-0 flex-col items-center justify-center rounded-md text-sm disabled:cursor-not-allowed {c.selected
									? 'bg-brand-600 text-white'
									: c.between
										? 'bg-brand-100'
										: 'enabled:hover:bg-brand-50'} {c.past || c.strike ? (c.selected ? '' : 'text-slate-400') : ''}"
								aria-label={c.label}
								aria-pressed={c.selected ? true : undefined}
								disabled={c.disabled}
								onclick={() => select(date)}
							>
								<span class={c.strike ? 'line-through' : ''}>{Number(date.slice(8))}</span>
								{#if c.full}
									<span class="text-[10px] leading-tight">Full</span>
								{:else if !c.past && c.day?.fromCents != null}
									<span class="text-[10px] leading-tight">{shortPrice(c.day.fromCents)}</span>
									{#if c.day.minLos !== null && c.day.minLos > 1}<span class="text-[10px] leading-tight">min {c.day.minLos}</span>{/if}
								{/if}
							</button>
						{/each}
					</div>
				</div>
			{/each}
		</div>
		</div>

		<div class="flex flex-wrap items-center justify-between gap-x-3">
			<p class="text-sm font-medium" aria-live="polite">
				{#if checkIn === null}
					Select check-in
				{:else if checkOut === null}
					Select check-out (minimum {nights(cache.get(checkIn)?.minLos ?? 1)})
				{:else}
					{formatDate(checkIn)} → {formatDate(checkOut)} · {nights(diffDays(checkIn, checkOut))}
				{/if}
			</p>
			{#if checkIn !== null}
				<button type="button" class="min-h-8 px-1 text-sm text-brand-700 hover:underline" onclick={() => ([checkIn, checkOut] = [null, null])}>Clear dates</button>
			{/if}
		</div>
		<p class="text-xs text-slate-500">{rate ? `Each day shows the ${rate.name} price for one room that night, before taxes.` : 'Each day shows the lowest price for one room that night, before taxes.'}</p>
	{:else if !error}
		<p class="text-sm text-slate-500">Loading calendar…</p>
	{/if}
</div>

<style>
	.bar {
		animation: slide 1s ease-in-out infinite;
	}
	@keyframes slide {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(300%);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.bar {
			animation: none;
			width: 100%;
		}
	}
</style>
