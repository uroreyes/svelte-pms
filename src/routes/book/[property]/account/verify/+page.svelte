<script lang="ts">
	import { onMount } from 'svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { enhance } from '$app/forms';
	import { appPath } from '$lib/shared/paths';
	import PageBand from '$lib/features/booking-engine/ui/PageBand.svelte';

	let { form, params } = $props();
	let token = $state('');
	let pending = $state(false);

	// The token is in the fragment, so it never reaches the server until the guest submits.
	function readToken() {
		token = new URLSearchParams(location.hash.slice(1)).get('t') ?? '';
	}
	onMount(readToken);

	// A second click would spend the link twice and show an error after success.
	const submit: SubmitFunction = () => {
		pending = true;
		return async ({ update }) => {
			await update();
			pending = false;
		};
	};
</script>

<svelte:window onhashchange={readToken} />
<svelte:head><title>Confirm your email</title></svelte:head>

<main class="flex-1 bg-slate-50">
	<PageBand title="Confirm your email" />
	<div class="mx-auto max-w-lg space-y-4 px-4 py-6 sm:px-8 sm:py-10">
	{#if form?.done}
		<p role="status" class="text-sm text-emerald-800">{form.message}</p>
	{:else}
		{#if form?.message}
			<p role="alert" class="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{form.message}</p>
		{/if}
		{#if token}
			<form method="POST" use:enhance={submit} class="card space-y-3 p-4">
				<input type="hidden" name="token" value={token} />
				<p class="text-sm">Press the button to confirm your email address.</p>
				<button class="btn-primary w-full" disabled={pending}>Confirm email</button>
			</form>
		{:else}
			<p class="text-sm">Open the link in the email we sent you. You can ask for a new one from your account.</p>
		{/if}
	{/if}
	<p class="text-sm"><a class="text-brand-700 hover:underline" href={appPath(`/book/${params.property}/account`)}>Go to my account</a></p>
	</div>
</main>
