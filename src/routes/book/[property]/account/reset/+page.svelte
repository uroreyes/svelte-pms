<script lang="ts">
	import { onMount } from 'svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { enhance } from '$app/forms';
	import { appPath } from '$lib/shared/paths';
	import PageBand from '$lib/features/booking-engine/ui/PageBand.svelte';

	let { data, form, params } = $props();
	let token = $state('');
	let pending = $state(false);
	const accountHref = $derived(appPath(`/book/${params.property}/account`));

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
<svelte:head><title>Reset your password</title></svelte:head>

<main class="flex-1 bg-slate-50">
	<PageBand title="Reset your password" />
	<div class="mx-auto max-w-lg space-y-4 px-4 py-6 sm:px-8 sm:py-10">
	{#if !data.mailEnabled}
		<p class="text-sm">Password reset is not available online. Please contact the hotel.</p>
	{:else if form?.done}
		<p role="status" class="text-sm text-emerald-800">{form.message}</p>
	{:else}
		{#if form?.message}
			<p role="alert" class="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{form.message}</p>
		{/if}
		{#if token}
			<form method="POST" action="?/confirm" use:enhance={submit} class="card space-y-3 p-4">
				<input type="hidden" name="token" value={token} />
				<div>
					<label class="label" for="r-pw">New password (at least 8 characters)</label>
					<input class="input" id="r-pw" name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="200" />
				</div>
				<button class="btn-primary w-full" disabled={pending}>Set new password</button>
			</form>
			<button type="button" class="text-sm text-brand-700 hover:underline" onclick={() => (token = '')}>Get a new link</button>
		{:else}
			<form method="POST" action="?/request" use:enhance={submit} class="card space-y-3 p-4">
				<div>
					<label class="label" for="r-em">Email</label>
					<input class="input" id="r-em" name="email" type="email" autocomplete="email" required maxlength="254" />
				</div>
				<button class="btn-primary w-full" disabled={pending}>Send reset link</button>
			</form>
		{/if}
	{/if}
	<p class="text-sm"><a class="text-brand-700 hover:underline" href={accountHref}>Go to log in</a></p>
	</div>
</main>
