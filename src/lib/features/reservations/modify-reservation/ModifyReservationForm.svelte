<script lang="ts">
	import { addDays } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import { guestLimits, limitText, occupancyProblem, type OccupancyLimits } from '$lib/shared/domain/occupancy';
	import { extrasText } from '$lib/shared/domain/price-lines';
	import { extraCharge, type ExtraTerms } from '$lib/shared/domain/pricing';
	import { createAction } from '$lib/shared/ui/action.svelte';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { ModifyReservation } from './contract';

	interface Props {
		reservation: { id: string; status: string; checkIn: string; checkOut: string; adults: number; children: number; roomType: { id: string }; ratePlan: { id: string | null; name: string } & ExtraTerms };
		roomTypes: ({ id: string; name: string; plans: ({ id: string | null; name: string } & ExtraTerms)[] } & OccupancyLimits)[];
		businessDate: string;
		currency: string;
	}
	let { reservation: r, roomTypes, businessDate, currency }: Props = $props();
	const inHouse = $derived(r.status === 'CHECKED_IN');
	const action = createAction(ModifyReservation);
	// svelte-ignore state_referenced_locally
	let form = $state({ checkIn: r.checkIn, checkOut: r.checkOut, roomTypeId: r.roomType.id, ratePlanId: r.ratePlan.id ?? '', adults: r.adults, children: r.children, repriceExisting: false });
	let done = $state('');

	const type = $derived(roomTypes.find((t) => t.id === form.roomTypeId));
	// The booked plan stays listed when it is not one of this room type's plans: after a room move, or when disabled.
	const plans = $derived.by(() => {
		const own = type?.plans ?? [];
		const keep = form.roomTypeId === r.roomType.id && (inHouse || r.ratePlan.id !== null) && !own.some((p) => p.id === r.ratePlan.id);
		return keep ? [r.ratePlan, ...own] : own;
	});
	const planFromOtherType = $derived(inHouse && r.ratePlan.id !== null && !type?.plans.some((p) => p.id === r.ratePlan.id));
	const partyChanged = $derived(form.adults !== r.adults || form.children !== r.children);
	const typeChanged = $derived(form.roomTypeId !== r.roomType.id);
	// Never below the booking's own numbers: an older over-limit booking can still change its dates.
	const inputMax = $derived.by(() => {
		const limit = type ? guestLimits(type, form) : { adults: 20, children: 20 };
		return { adults: Math.max(limit.adults, r.adults), children: Math.max(limit.children, r.children) };
	});
	// Same rule as the server: occupancy is checked only when the party or the room type changes.
	const problem = $derived(type && (partyChanged || typeChanged) ? occupancyProblem(type, form) : null);
	const extras = $derived.by(() => {
		const plan = plans.find((p) => (p.id ?? '') === form.ratePlanId);
		const reprices = partyChanged || typeChanged || form.ratePlanId !== (r.ratePlan.id ?? '') || form.repriceExisting;
		return plan && reprices ? extrasText(extraCharge(plan, form), (c) => formatMoney(c, currency)) : '';
	});

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		const { ratePlanId, ...rest } = form;
		const result = await action.run({ reservationId: r.id, ...rest, ratePlanId: ratePlanId || undefined, ...(inHouse ? { checkIn: undefined, roomTypeId: undefined, ratePlanId: undefined } : {}) });
		done = result ? `Saved · new total ${formatMoney(result.quotedTotalCents, currency)}` : '';
	}
</script>

<form onsubmit={submit} class="space-y-3">
	<div class="grid grid-cols-2 gap-2">
		<div><label class="label" for="mr-in">Arrival</label><input id="mr-in" class="input" type="date" min={businessDate} bind:value={form.checkIn} disabled={inHouse} /></div>
		<div><label class="label" for="mr-out">Departure</label><input id="mr-out" class="input" type="date" min={addDays(inHouse ? businessDate : form.checkIn, 1)} bind:value={form.checkOut} /></div>
		<div class="col-span-2">
			<label class="label" for="mr-type">Room type</label>
			<select id="mr-type" class="input" bind:value={form.roomTypeId} disabled={inHouse}>
				{#each roomTypes as t (t.id)}<option value={t.id}>{t.name} (sleeps {t.maxOccupancy})</option>{/each}
			</select>
		</div>
		<div class="col-span-2">
			<label class="label" for="mr-plan">Rate plan</label>
			<select id="mr-plan" class="input" bind:value={form.ratePlanId} disabled={inHouse}>
				{#each plans as p (p.id ?? 'std')}<option value={p.id ?? ''}>{p.name}</option>{/each}
			</select>
		</div>
		<div><label class="label" for="mr-ad">Adults</label><input id="mr-ad" class="input" type="number" min="1" max={inputMax.adults} bind:value={form.adults} /></div>
		<div><label class="label" for="mr-ch">Children</label><input id="mr-ch" class="input" type="number" min="0" max={inputMax.children} bind:value={form.children} /></div>
	</div>
	{#if type}<p class="text-xs text-slate-500">{limitText(type)}</p>{/if}
	{#if problem}<p class="text-sm text-rose-700" role="alert">{problem}</p>{/if}
	{#if extras}<p class="text-xs text-slate-600">Additional guests at today's charges: {extras}</p>{/if}
	<label class="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" bind:checked={form.repriceExisting} /> Re-price existing nights at today's rates</label>
	{#if inHouse}<p class="text-xs text-slate-500">In-house: only departure and party can change. Use <i>Room move</i> to change rooms.</p>{/if}
	{#if planFromOtherType && form.repriceExisting}<p class="text-xs text-amber-700">All unsettled nights, including past ones, will use today's price of {type?.name}, the current room type.</p>{/if}
	{#if inHouse && (partyChanged || form.repriceExisting)}<p class="text-xs text-amber-700">Nights already on the bill are voided and posted again at the new price.</p>{/if}
	<ErrorNote error={action.error} />
	{#if done && !action.error}<p class="text-xs text-emerald-700">{done}</p>{/if}
	<button class="btn-secondary w-full" disabled={action.pending || !!problem}>Save changes</button>
</form>
