<script lang="ts">
	import { formatMoney } from '$lib/shared/domain/money';
	import { limitText, OCCUPANCY_DEFAULTS } from '$lib/shared/domain/occupancy';
	import { createAction } from '$lib/shared/ui/action.svelte';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import MoneyInput from '$lib/shared/ui/MoneyInput.svelte';
	import StatusBadge from '$lib/shared/ui/StatusBadge.svelte';
	import { CreateRoomType } from '$lib/features/setup/create-room-type/contract';
	import { CreateRoomUnit } from '$lib/features/setup/create-room-unit/contract';
	import { UpdateRoomType } from '$lib/features/setup/update-room-type/contract';
	import PhotoManager from '$lib/features/setup/upload-photo/PhotoManager.svelte';
	import RatePlansEditor from '$lib/features/setup/upsert-rate-plan/RatePlansEditor.svelte';

	let { data } = $props();
	const s = $derived(data.setup);
	const SETUP = ['app:setup'];
	const money = (c: number) => formatMoney(c, s.property.currency);
	const addType = createAction(CreateRoomType, { invalidates: SETUP });
	const addUnit = createAction(CreateRoomUnit, { invalidates: SETUP });
	const saveContent = createAction(UpdateRoomType, { invalidates: SETUP });
	/** Room type whose content was submitted last; its card shows the result. */
	let contentId = $state('');
	let contentSaved = $state(false);
	/** Room type whose guest limits were submitted last. */
	const saveLimits = createAction(UpdateRoomType, { invalidates: SETUP });
	let limitsId = $state('');
	let limitsSaved = $state(false);
	/** A cap left empty (null) means no separate limit. */
	const newType = () => ({
		name: '',
		baseRateCents: null as number | null,
		baseOccupancy: OCCUPANCY_DEFAULTS.included as number,
		maxOccupancy: OCCUPANCY_DEFAULTS.max as number,
		maxAdults: null as number | null,
		maxChildren: null as number | null,
		amenities: ''
	});
	let type = $state(newType());
	let unit = $state({ roomTypeId: '', roomNumber: '', floor: 1 });

	async function submitType(e: SubmitEvent) {
		e.preventDefault();
		const ok = await addType.run({
			name: type.name,
			baseRateCents: type.baseRateCents ?? 0,
			baseOccupancy: type.baseOccupancy,
			maxOccupancy: type.maxOccupancy,
			maxAdults: type.maxAdults,
			maxChildren: type.maxChildren,
			amenities: type.amenities.split(',').map((a) => a.trim()).filter(Boolean)
		});
		if (ok) type = newType();
	}
	async function submitUnit(e: SubmitEvent) {
		e.preventDefault();
		if (await addUnit.run(unit)) unit = { ...unit, roomNumber: '' };
	}
	async function submitContent(e: SubmitEvent & { currentTarget: HTMLFormElement }, roomTypeId: string) {
		e.preventDefault();
		const f = new FormData(e.currentTarget);
		contentId = roomTypeId;
		contentSaved = false;
		contentSaved = !!(await saveContent.run({
			roomTypeId,
			description: String(f.get('description') ?? ''),
			bedType: String(f.get('bedType') ?? ''),
			sizeSqm: f.get('sizeSqm') ? Number(f.get('sizeSqm')) : null
		}));
	}
	async function submitLimits(e: SubmitEvent & { currentTarget: HTMLFormElement }, roomTypeId: string) {
		e.preventDefault();
		const f = new FormData(e.currentTarget);
		const cap = (name: string) => (f.get(name) ? Number(f.get(name)) : null);
		limitsId = roomTypeId;
		limitsSaved = false;
		limitsSaved = !!(await saveLimits.run({
			roomTypeId,
			occupancy: { maxOccupancy: Number(f.get('maxOccupancy')), maxAdults: cap('maxAdults'), maxChildren: cap('maxChildren') }
		}));
	}
</script>

<div class="mb-4 grid gap-4 lg:grid-cols-2">
	<section class="card p-4">
		<h2 class="mb-3 font-semibold">Add room type</h2>
		<form onsubmit={submitType} class="grid grid-cols-2 gap-2 sm:grid-cols-4">
			<input class="input col-span-2" bind:value={type.name} placeholder="Name, e.g. Deluxe King" required aria-label="Room type name" />
			<div class="col-span-2"><MoneyInput bind:cents={type.baseRateCents} required placeholder="Base rate" /></div>
			<label class="text-xs text-slate-600">Included guests <input class="input" type="number" min="1" max={type.maxOccupancy} required bind:value={type.baseOccupancy} /></label>
			<label class="text-xs text-slate-600">Maximum guests <input class="input" type="number" min="1" max="20" required bind:value={type.maxOccupancy} /></label>
			<label class="text-xs text-slate-600">Max adults <input class="input" type="number" min="1" max={type.maxOccupancy} placeholder="No limit" bind:value={type.maxAdults} /></label>
			<label class="text-xs text-slate-600">Max children <input class="input" type="number" min="0" max={type.maxOccupancy} placeholder="No limit" bind:value={type.maxChildren} /></label>
			<input class="input col-span-2 sm:col-span-3" bind:value={type.amenities} placeholder="Amenities (comma separated)" aria-label="Amenities" />
			<button class="btn-primary" disabled={addType.pending}>Add type</button>
			<div class="col-span-full"><ErrorNote error={addType.error} /></div>
		</form>
	</section>
	<section class="card p-4">
		<h2 class="mb-3 font-semibold">Add physical room</h2>
		<form onsubmit={submitUnit} class="grid grid-cols-2 gap-2 sm:grid-cols-4">
			<select class="input col-span-2" bind:value={unit.roomTypeId} required aria-label="Room type">
				<option value="" disabled>Room type…</option>
				{#each s.roomTypes as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
			</select>
			<input class="input" bind:value={unit.roomNumber} placeholder="Room no." required maxlength="10" aria-label="Room number" />
			<label class="flex items-center gap-1 text-xs text-slate-600">Floor <input class="input" type="number" bind:value={unit.floor} aria-label="Floor" /></label>
			<button class="btn-primary col-span-2 sm:col-span-4" disabled={addUnit.pending}>Add room</button>
			<div class="col-span-full"><ErrorNote error={addUnit.error} /></div>
		</form>
	</section>
</div>

<div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
	{#each s.roomTypes as t (t.id)}
		<section class="card p-4">
			<div class="flex justify-between font-semibold"><span>{t.name}</span><span>{money(t.baseRateCents)}</span></div>
			<div class="text-xs text-slate-500">Sleeps up to {t.maxOccupancy}{t.amenities.length ? ` · ${t.amenities.join(', ')}` : ''}</div>
			{#if t.maxAdults !== null || t.maxChildren !== null}<div class="text-xs text-slate-500">{limitText(t)}</div>{/if}
			<details class="mt-2 mb-3">
				<summary class="cursor-pointer text-sm font-medium text-brand-700">Guest limits</summary>
				<form onsubmit={(e) => submitLimits(e, t.id)} class="mt-2 grid grid-cols-3 gap-2">
					<label><span class="label">Maximum guests</span><input class="input" name="maxOccupancy" type="number" min="1" max="20" required value={t.maxOccupancy} /></label>
					<label><span class="label">Max adults</span><input class="input" name="maxAdults" type="number" min="1" max="20" placeholder="No limit" value={t.maxAdults ?? ''} /></label>
					<label><span class="label">Max children</span><input class="input" name="maxChildren" type="number" min="0" max="20" placeholder="No limit" value={t.maxChildren ?? ''} /></label>
					<p class="col-span-3 text-xs text-slate-500">Applies to new bookings and to changes of guests or room type.</p>
					{#if limitsId === t.id}<div class="col-span-3 empty:hidden"><ErrorNote error={saveLimits.error} /></div>{/if}
					<div class="col-span-3 flex items-center gap-3">
						<button class="btn-primary" disabled={saveLimits.pending}>Save limits</button>
						{#if limitsId === t.id && limitsSaved}<span role="status" class="text-xs text-emerald-700">Saved</span>{/if}
					</div>
				</form>
			</details>
			<h3 class="label">Rate plans</h3>
			<div class="mb-3 border-b border-slate-100 pb-3"><RatePlansEditor roomType={t} plans={t.ratePlans} currency={s.property.currency} invalidates={SETUP} /></div>
			<h3 class="label">Rooms ({t.units.length})</h3>
			<div class="flex flex-wrap gap-1">{#each t.units as u (u.id)}<span class="flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs">{u.roomNumber}<StatusBadge status={u.housekeepingStatus} /></span>{:else}<span class="text-xs text-slate-400">No rooms yet</span>{/each}</div>
			<details class="mt-3 border-t border-slate-100 pt-3">
				<summary class="cursor-pointer text-sm font-medium text-brand-700">Hotel page content</summary>
				<form onsubmit={(e) => submitContent(e, t.id)} class="mt-3 mb-4 grid grid-cols-2 gap-2">
					<label class="col-span-2"><span class="label">Description</span><textarea class="input" name="description" rows="4" maxlength="1000" value={t.description}></textarea></label>
					<label><span class="label">Bed type</span><input class="input" name="bedType" maxlength="60" value={t.bedType} placeholder="e.g. 1 king bed" /></label>
					<label><span class="label">Size (m²)</span><input class="input" name="sizeSqm" type="number" min="1" max="1000" step="1" value={t.sizeSqm ?? ''} /></label>
					{#if contentId === t.id}<div class="col-span-2 empty:hidden"><ErrorNote error={saveContent.error} /></div>{/if}
					<div class="col-span-2 flex items-center gap-3">
						<button class="btn-primary" disabled={saveContent.pending}>Save content</button>
						{#if contentId === t.id && contentSaved}<span role="status" class="text-xs text-emerald-700">Saved</span>{/if}
					</div>
				</form>
				<PhotoManager slug={s.property.slug} roomTypeId={t.id} photos={t.photos} />
			</details>
		</section>
	{:else}
		<p class="text-sm text-slate-500">No room types yet — add one above.</p>
	{/each}
</div>
