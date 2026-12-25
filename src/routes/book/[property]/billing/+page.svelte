<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { appPath } from '$lib/shared/paths';
	import { loadDraft, missingStep, saveDraft, stepPath } from '$lib/features/booking-engine/wizard';

	let { data } = $props();
	// svelte-ignore state_referenced_locally
	let draft = $state(loadDraft(data.slug));
	$effect(() => saveDraft(data.slug, draft));

	const guestName = $derived(`${draft.guest.firstName.trim()} ${draft.guest.lastName.trim()}`.trim().slice(0, 120));
	// Not stored: a billing name equal to the guest name restores the tick after refresh or Back.
	// svelte-ignore state_referenced_locally
	let sameName = $state(draft.billing.name !== '' && draft.billing.name === guestName);
	$effect(() => {
		if (sameName) draft.billing.name = guestName;
	});

	async function submit(e: SubmitEvent & { currentTarget: HTMLFormElement }) {
		e.preventDefault();
		const form = e.currentTarget;
		// `required` accepts blanks, the payment guard does not: trim, then let the browser point at the empty field.
		for (const key of ['firstName', 'lastName', 'email'] as const) draft.guest[key] = draft.guest[key].trim();
		for (const key of ['name', 'address'] as const) draft.billing[key] = draft.billing[key].trim();
		await tick();
		if (missingStep(draft, 'payment') || !form.checkValidity()) {
			form.reportValidity();
			return;
		}
		saveDraft(data.slug, draft);
		await goto(appPath(stepPath(data.slug, 'payment')));
	}
</script>

<svelte:head><title>Billing details</title></svelte:head>

<main class="mx-auto max-w-3xl p-4 sm:p-8">
	<h1 class="mb-6 text-2xl font-semibold">Billing details</h1>
	<form onsubmit={submit} class="space-y-4">
		<section class="card grid gap-3 p-4 sm:grid-cols-2">
			<h2 class="font-semibold sm:col-span-2">Guest details</h2>
			<div><label class="label" for="g-fn">First name</label><input id="g-fn" class="input" bind:value={draft.guest.firstName} required maxlength="60" autocomplete="given-name" /></div>
			<div><label class="label" for="g-ln">Last name</label><input id="g-ln" class="input" bind:value={draft.guest.lastName} required maxlength="60" autocomplete="family-name" /></div>
			<div><label class="label" for="g-em">Email</label><input id="g-em" class="input" type="email" pattern="[^@\s]+@[^@\s]+\.[^@\s]+" title="Enter an address like name@example.com" bind:value={draft.guest.email} required maxlength="254" autocomplete="email" /></div>
			<div><label class="label" for="g-ph">Phone (optional)</label><input id="g-ph" class="input" pattern="[0-9+\(\)\-.\s]*" title="Digits, spaces and + ( ) - . only" bind:value={draft.guest.phone} maxlength="40" autocomplete="tel" /></div>
			<div class="sm:col-span-2"><label class="label" for="g-no">Special requests (optional)</label><textarea id="g-no" class="input" rows="2" bind:value={draft.notes} maxlength="500"></textarea></div>
		</section>
		<section class="card grid gap-3 p-4 sm:grid-cols-2">
			<h2 class="font-semibold sm:col-span-2">Billing</h2>
			<label class="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" bind:checked={sameName} /> Billing name is the same as guest name</label>
			<div><label class="label" for="b-na">Billing name</label><input id="b-na" class="input" bind:value={draft.billing.name} readonly={sameName} required maxlength="120" autocomplete="billing name" /></div>
			<div><label class="label" for="b-co">Company (optional)</label><input id="b-co" class="input" bind:value={draft.billing.company} maxlength="160" autocomplete="billing organization" /></div>
			<div class="sm:col-span-2"><label class="label" for="b-ad">Billing address</label><textarea id="b-ad" class="input" rows="3" bind:value={draft.billing.address} required maxlength="400" autocomplete="billing street-address"></textarea></div>
			<div><label class="label" for="b-tx">Tax ID (optional)</label><input id="b-tx" class="input" bind:value={draft.billing.taxId} maxlength="40" /></div>
		</section>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<a class="text-sm text-brand-700 hover:underline" href={appPath(stepPath(data.slug, 'review'))}>Back to review</a>
			<button class="btn-primary">Continue to payment</button>
		</div>
	</form>
</main>
