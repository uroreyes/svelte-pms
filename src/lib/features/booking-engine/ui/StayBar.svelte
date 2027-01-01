<!-- Dates, guests and rooms on the hotel and results pages. Nothing is applied until "Check availability". -->
<script lang="ts">
	import { MAX_STAY_NIGHTS } from '$lib/shared/domain/availability';
	import { addDays } from '$lib/shared/domain/dates';
	import { occupancyProblem, type OccupancyLimits } from '$lib/shared/domain/occupancy';
	import { CALENDAR_MAX_AHEAD_DAYS } from '../get-calendar/contract';
	import type { Stay } from '../room-booking.svelte';
	import { moveCheckIn } from '../wizard';
	import DatePicker from './DatePicker.svelte';
	import GuestPicker from './GuestPicker.svelte';

	let {
		today,
		stay = $bindable(),
		maxRooms,
		limits,
		busy,
		oncheck
	}: { /** Hotel's business date. */ today: string; stay: Stay; maxRooms: number; /** The loosest per-room limits of the hotel. */ limits: OccupancyLimits; busy: boolean; oncheck: () => void } = $props();
</script>

<form
	aria-label="Check availability"
	class="grid grid-cols-2 gap-x-2 gap-y-1 bg-brand-600 p-3 text-white sm:p-4 lg:grid-cols-[1fr_1fr_1.35fr_auto] lg:items-center lg:gap-x-3 lg:rounded-lg lg:shadow-xl"
	onsubmit={(e) => {
		e.preventDefault();
		oncheck();
	}}
>
	<DatePicker label="Check in" value={stay.checkIn} min={today} max={addDays(today, CALENDAR_MAX_AHEAD_DAYS)} onpick={(date) => Object.assign(stay, moveCheckIn(stay, date))} />
	<DatePicker label="Check out" value={stay.checkOut} min={addDays(stay.checkIn, 1)} max={addDays(stay.checkIn, MAX_STAY_NIGHTS)} onpick={(date) => (stay.checkOut = date)} alignEnd />
	<div class="col-span-2 lg:col-span-1">
		<GuestPicker bind:rooms={stay.rooms} bind:adults={stay.adults} bind:children={stay.children} {maxRooms} {limits} dark />
	</div>
	<button class="btn-sand col-span-2 mt-2 lg:col-span-1 lg:mt-0" disabled={busy || occupancyProblem(limits, stay) !== null}>{busy ? 'Checking…' : 'Check availability'}</button>
</form>
