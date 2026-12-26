<!-- "My account" in the guest nav, with Log out under it. -->
<script lang="ts">
	import type { SubmitFunction } from '@sveltejs/kit';
	import { enhance } from '$app/forms';
	import { afterNavigate } from '$app/navigation';
	import { appPath } from '$lib/shared/paths';
	import { clearDone, clearDraft } from '../wizard';

	let { slug, active }: { slug: string; active: boolean } = $props();

	let menu = $state<HTMLDetailsElement>();
	let open = $state(false);
	let pending = $state(false);
	let failed = $state(false);

	afterNavigate(() => {
		open = false;
	});

	// Shared computers: the next guest must not see this one's details.
	const logout: SubmitFunction = () => {
		pending = true;
		failed = false;
		return async ({ result, update }) => {
			if (result.type === 'redirect') {
				clearDraft(slug);
				clearDone(slug);
				await update();
			} else {
				failed = true;
			}
			pending = false;
		};
	};

	const item = 'flex min-h-11 w-full items-center px-4 text-left hover:bg-slate-50';
</script>

<svelte:window
	onclick={(e) => {
		if (open && !menu?.contains(e.target as Node)) open = false;
	}}
	onkeydown={(e) => {
		if (open && e.key === 'Escape') {
			open = false;
			menu?.querySelector('summary')?.focus();
		}
	}}
/>

<details bind:this={menu} bind:open class="relative">
	<summary class="flex cursor-pointer list-none items-center gap-1 py-3 hover:text-brand-600 [&::-webkit-details-marker]:hidden {active ? 'font-semibold' : 'text-slate-600'}">
		My account
		<svg aria-hidden="true" class="h-4 w-4 transition-transform {open ? 'rotate-180' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
	</summary>
	<div class="absolute top-full right-0 z-20 w-48 rounded border border-slate-200 bg-white py-1 shadow-lg">
		<a class={item} href={appPath(`/book/${slug}/account`)} onclick={() => (open = false)}>My bookings</a>
			<a class={item} href={appPath(`/book/${slug}/account/profile`)} onclick={() => (open = false)}>My profile</a>
		<form method="POST" action={appPath(`/book/${slug}/account?/logout`)} use:enhance={logout} class="border-t border-slate-200">
			<button class={item} disabled={pending}>{pending ? 'Logging out…' : 'Log out'}</button>
			{#if failed}<p role="alert" class="px-4 pb-2 text-rose-800">Could not log out. Try again.</p>{/if}
		</form>
	</div>
</details>
