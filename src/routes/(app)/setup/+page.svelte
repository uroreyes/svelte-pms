<script lang="ts">
	import { ROOM_POSTING_MODES, type RoomPostingMode } from '$lib/shared/domain/enums';
	import { createAction } from '$lib/shared/ui/action.svelte';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { UpdatePropertySettings } from '$lib/features/setup/update-property-settings/contract';
	import PhotoManager from '$lib/features/setup/upload-photo/PhotoManager.svelte';
	import BannerForm from '$lib/features/setup/update-banner/BannerForm.svelte';
	import PaymentQrManager from '$lib/features/setup/upload-payment-qr/PaymentQrManager.svelte';

	let { data } = $props();
	const save = createAction(UpdatePropertySettings, { invalidates: ['app:setup'] });
	// svelte-ignore state_referenced_locally
	let prop = $state({ ...data.setup.property });
	// svelte-ignore state_referenced_locally
	let facilities = $state(data.setup.property.facilities.join('\n'));
	let saved = $state(false);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		saved = !!(await save.run({
			name: prop.name,
			address: prop.address,
			currency: prop.currency,
			timezone: prop.timezone,
			roomPostingMode: prop.roomPostingMode as RoomPostingMode,
			bankTransferDetails: prop.bankTransferDetails,
			paymentEmail: prop.paymentEmail.trim(),
			description: prop.description,
			facilities: facilities.split('\n').map((f) => f.trim()).filter(Boolean),
			checkInTime: prop.checkInTime,
			checkOutTime: prop.checkOutTime,
			importantInfo: prop.importantInfo,
			childPolicy: prop.childPolicy,
			extraBedPolicy: prop.extraBedPolicy,
			petPolicy: prop.petPolicy,
			bookingTerms: prop.bookingTerms,
			holdMinutes: prop.holdMinutes
		}));
	}
</script>

<section class="card max-w-3xl p-4">
	<h2 class="mb-3 font-semibold">Property details</h2>
	<form onsubmit={submit} class="grid gap-3 sm:grid-cols-2">
		<div><label class="label" for="p-n">Name</label><input id="p-n" class="input" bind:value={prop.name} required /></div>
		<div><label class="label" for="p-a">Address</label><input id="p-a" class="input" bind:value={prop.address} /></div>
		<div><label class="label" for="p-c">Currency</label><input id="p-c" class="input" bind:value={prop.currency} maxlength="3" required /></div>
		<div><label class="label" for="p-tz">Timezone</label><input id="p-tz" class="input" bind:value={prop.timezone} required /></div>
		<div>
			<label class="label" for="p-pm">Room charge posting</label>
			<select id="p-pm" class="input" bind:value={prop.roomPostingMode}>{#each ROOM_POSTING_MODES as m (m)}<option value={m}>{m === 'UPFRONT' ? 'Whole stay at check-in' : 'Nightly (night audit)'}</option>{/each}</select>
		</div>
		<div>
			<label class="label" for="p-hm">Room hold time (minutes)</label>
			<input id="p-hm" type="number" class="input" min="1" max="60" step="1" required aria-describedby="p-hm-hint" bind:value={prop.holdMinutes} />
			<p id="p-hm-hint" class="mt-1 text-xs text-slate-500">How long the online booking page reserves a guest's rooms.</p>
		</div>
		<div class="sm:col-span-2">
			<label class="label" for="p-pe">Payment email</label>
			<input id="p-pe" type="email" class="input" maxlength="254" aria-describedby="p-pe-hint" bind:value={prop.paymentEmail} />
			<p id="p-pe-hint" class="mt-1 text-xs text-slate-500">Guests email their transfer proof here. Required to offer GCash / bank transfer.</p>
		</div>
		<div class="sm:col-span-2">
			<label class="label" for="p-bt">Bank deposit details</label>
			<textarea id="p-bt" class="input" rows="4" maxlength="500" aria-describedby="p-bt-hint" bind:value={prop.bankTransferDetails}></textarea>
			<p id="p-bt-hint" class="mt-1 text-xs text-slate-500">Shown to anyone using the public booking page. Guests transfer the first night and pay the rest at the hotel. Transfer bookings stay pending until front desk confirms the payment. Leave empty to hide bank transfer details.</p>
		</div>
		<h3 class="mt-2 font-semibold sm:col-span-2">Hotel page content</h3>
		<p class="-mt-2 text-xs text-slate-500 sm:col-span-2">Shown on the public booking page. Empty fields are hidden.</p>
		<div class="sm:col-span-2"><label class="label" for="p-d">Description</label><textarea id="p-d" class="input" rows="5" maxlength="2000" bind:value={prop.description}></textarea></div>
		<div class="sm:col-span-2">
			<label class="label" for="p-f">Facilities</label>
			<textarea id="p-f" class="input" rows="5" aria-describedby="p-f-hint" bind:value={facilities}></textarea>
			<p id="p-f-hint" class="mt-1 text-xs text-slate-500">One per line. Up to 40 lines of 60 characters.</p>
		</div>
		<div><label class="label" for="p-ci">Check-in time</label><input id="p-ci" class="input" bind:value={prop.checkInTime} maxlength="40" placeholder="e.g. From 14:00" /></div>
		<div><label class="label" for="p-co">Check-out time</label><input id="p-co" class="input" bind:value={prop.checkOutTime} maxlength="40" placeholder="e.g. Until 11:00" /></div>
		<div class="sm:col-span-2"><label class="label" for="p-ii">Important information</label><textarea id="p-ii" class="input" rows="4" maxlength="2000" bind:value={prop.importantInfo}></textarea></div>
		<div class="sm:col-span-2"><label class="label" for="p-cp">Child policy</label><textarea id="p-cp" class="input" rows="3" maxlength="1000" bind:value={prop.childPolicy}></textarea></div>
		<div class="sm:col-span-2"><label class="label" for="p-eb">Extra bed policy</label><textarea id="p-eb" class="input" rows="3" maxlength="1000" bind:value={prop.extraBedPolicy}></textarea></div>
		<div class="sm:col-span-2"><label class="label" for="p-pp">Pet policy</label><textarea id="p-pp" class="input" rows="3" maxlength="1000" bind:value={prop.petPolicy}></textarea></div>
		<div class="sm:col-span-2"><label class="label" for="p-t">Booking terms</label><textarea id="p-t" class="input" rows="6" maxlength="4000" bind:value={prop.bookingTerms}></textarea></div>
		<div class="sm:col-span-2"><ErrorNote error={save.error} /></div>
		<div class="flex items-center gap-3 sm:col-span-2">
			<button class="btn-primary" disabled={save.pending}>Save property</button>
			{#if saved && !save.error}<span class="text-xs text-emerald-700">Saved</span>{/if}
		</div>
	</form>
</section>

<section class="card mt-4 max-w-3xl p-4">
	<h2 class="mb-3 font-semibold">Payment QR codes</h2>
	<PaymentQrManager slug={data.setup.property.slug} qrs={data.setup.property.paymentQrs} />
</section>

<section class="card mt-4 max-w-3xl p-4">
	<h2 class="mb-3 font-semibold">Hotel photos</h2>
	<PhotoManager slug={data.setup.property.slug} roomTypeId={null} photos={data.setup.property.photos} />
</section>

<section class="card mt-4 max-w-3xl p-4">
	<h2 class="mb-3 font-semibold">Booking page banner</h2>
	<BannerForm slug={data.setup.property.slug} banner={data.setup.property.banner} />
</section>
