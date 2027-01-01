<!-- Price of a stay as line items: base rate, additional guests, taxes and the total. Maths lives in price-lines.ts. -->
<script lang="ts">
	import { formatDate } from '$lib/shared/domain/dates';
	import { formatMoney, type NightRate } from '$lib/shared/domain/money';
	import { addedTaxCents, stayLineLabel, stayLines, type StayLine } from '$lib/shared/domain/price-lines';
	import type { TaxLine } from '$lib/shared/domain/tax';

	let {
		nights,
		totalCents,
		taxes,
		currency,
		rooms = 1,
		showNights = false,
		totalLabel = 'Total, including taxes'
	}: {
		nights: NightRate[];
		totalCents: number;
		taxes?: TaxLine[];
		currency: string;
		rooms?: number;
		showNights?: boolean;
		totalLabel?: string;
	} = $props();

	const unitMoney = (cents: number) => formatMoney(cents, currency);
	const money = (cents: number) => formatMoney(cents * rooms, currency);
	const roomsText = $derived(rooms > 1 ? ` × ${rooms} rooms` : '');
	const lines = $derived(stayLines(nights));

	// Stored bookings have no tax breakdown: the difference to the nightly prices is shown as one line.
	const taxRows = $derived.by((): TaxLine[] => {
		if (taxes) return taxes;
		const storedTaxCents = addedTaxCents(nights, totalCents);
		return storedTaxCents === 0 ? [] : [{ ruleId: null, name: 'Taxes', amountCents: storedTaxCents }];
	});

	// One muted row per date under the base rate or the room rate line.
	function nightRows(line: StayLine): { date: string; amountCents: number }[] {
		return nights
			.filter((n) => (line.kind === 'BASE' ? n.baseCents != null : n.baseCents == null))
			.map((n) => ({ date: n.date, amountCents: n.baseCents ?? n.rateCents }));
	}
</script>

<dl class="space-y-0.5">
	{#each lines as line, i (i)}
		<div class="flex justify-between gap-3 text-slate-600">
			<dt class="min-w-0 break-words">{stayLineLabel(line, unitMoney)}{roomsText}</dt>
			<dd class="tabular-nums">{money(line.amountCents)}</dd>
		</div>
		{#if showNights && (line.kind === 'BASE' || line.kind === 'ALL_GUESTS')}
			{#each nightRows(line) as night, j (j)}
				<div class="flex justify-between gap-3 pl-3 text-xs text-slate-500">
					<dt>{formatDate(night.date, { weekday: 'short', day: 'numeric', month: 'short' })}</dt>
					<dd class="tabular-nums">{money(night.amountCents)}</dd>
				</div>
			{/each}
		{/if}
	{/each}
	{#each taxRows as tax, i (i)}
		<div class={['flex justify-between gap-3', tax.inclusive ? 'text-xs text-slate-500' : 'text-slate-600']}>
			<dt class="min-w-0 break-words">{tax.inclusive ? `${tax.name} (included)` : tax.name}</dt>
			<dd class="tabular-nums">{money(tax.amountCents)}</dd>
		</div>
	{/each}
	<div class="flex items-baseline justify-between gap-3 pt-1 font-semibold">
		<dt class="min-w-0">{totalLabel}</dt>
		<dd class="text-lg tabular-nums">{money(totalCents)}</dd>
	</div>
</dl>
