<script lang="ts">
	import type { SubmitFunction } from '@sveltejs/kit';
	import { enhance } from '$app/forms';
	import { loadDraft, saveDraft } from '$lib/features/booking-engine/wizard';

	let { data, form } = $props();
	let pending = $state('');
	const tabs = [
		{ id: 'profile', label: 'Profile details' },
		{ id: 'password', label: 'Change password' }
	] as const;
	let tab = $state<(typeof tabs)[number]['id']>('profile');
	let email = $derived(data.account?.email ?? '');

	const submit: SubmitFunction = ({ action }) => {
		pending = action.search;
		return async ({ result, update }) => {
			const profile = action.search === '?/profile';
			if (profile && result.type === 'success') {
				// Checkout fills only empty fields, so drop the old details from a draft in progress.
				const draft = loadDraft(data.slug);
				draft.guest = { ...draft.guest, firstName: '', lastName: '', email: '' };
				saveDraft(data.slug, draft);
			}
			// Keep what was typed, except passwords after a successful change.
			await update({ reset: !profile && result.type === 'success' });
			pending = '';
		};
	};
</script>

{#snippet reply(action: string)}
	{#if form?.action === action}
		<p role={form.done ? 'status' : 'alert'} class="rounded-md px-3 py-2 text-sm {form.done ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}">{form.message}</p>
	{/if}
{/snippet}

<svelte:head><title>My profile · {data.hotel.property.name}</title></svelte:head>

{#if data.account}
	<main class="min-h-[calc(100dvh-3rem)] bg-slate-50">
		<div class="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-8 sm:py-10">
			<h1 class="text-3xl sm:text-4xl">My profile</h1>

			<div role="group" aria-label="Profile sections" class="flex gap-1 border-b border-slate-200 text-sm">
				{#each tabs as t (t.id)}
					<button type="button" class="-mb-px min-h-11 border-b-2 px-3 {tab === t.id ? 'border-brand-600 font-semibold text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'}" aria-pressed={tab === t.id} onclick={() => (tab = t.id)}>{t.label}</button>
				{/each}
			</div>

			<!-- Both forms stay mounted, so switching tabs keeps what was typed. -->
			<form method="POST" action="?/profile" use:enhance={submit} class="card space-y-4 p-5" hidden={tab !== 'profile'}>
				<div class="grid gap-4 sm:grid-cols-2">
					<div><label class="label" for="p-fn">First name</label><input class="input" id="p-fn" name="firstName" value={data.account.firstName} autocomplete="given-name" required maxlength="60" pattern=".*\S.*" title="Enter a name" /></div>
					<div><label class="label" for="p-ln">Last name</label><input class="input" id="p-ln" name="lastName" value={data.account.lastName} autocomplete="family-name" required maxlength="60" pattern=".*\S.*" title="Enter a name" /></div>
				</div>
				<div><label class="label" for="p-em">Username (your email)</label><input class="input" id="p-em" name="email" type="email" bind:value={email} autocomplete="username" required maxlength="254" /></div>
				{#if email.trim().toLowerCase() !== data.account.email}
					<div><label class="label" for="p-pw">Current password (needed to change your email)</label><input class="input" id="p-pw" name="currentPassword" type="password" autocomplete="current-password" required maxlength="200" /></div>
				{/if}
				{@render reply('profile')}
				<button class="btn-primary" disabled={pending !== ''}>{pending === '?/profile' ? 'Saving…' : 'Save profile'}</button>
			</form>

			<form method="POST" action="?/password" use:enhance={submit} class="card space-y-4 p-5" hidden={tab !== 'password'}>
				<input type="email" value={data.account.email} autocomplete="username" hidden readonly />
				<div><label class="label" for="c-pw">Current password</label><input class="input" id="c-pw" name="currentPassword" type="password" autocomplete="current-password" required maxlength="200" /></div>
				<div><label class="label" for="n-pw">New password (at least 8 characters)</label><input class="input" id="n-pw" name="newPassword" type="password" autocomplete="new-password" required minlength="8" maxlength="200" /></div>
				{@render reply('password')}
				<button class="btn-primary" disabled={pending !== ''}>{pending === '?/password' ? 'Changing…' : 'Change password'}</button>
			</form>
		</div>
	</main>
{/if}
