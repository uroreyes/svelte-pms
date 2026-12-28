<script lang="ts">
	import '@fontsource-variable/karla';
	import '@fontsource-variable/newsreader';
	import { page } from '$app/state';
	import { appPath, routePath } from '$lib/shared/paths';
	import AccountMenu from '$lib/features/booking-engine/ui/AccountMenu.svelte';
	import SiteFooter from '$lib/features/booking-engine/ui/SiteFooter.svelte';
	import './guest.css';

	let { children, data } = $props();
	const base = $derived(`/book/${page.params.property}`);
	const current = $derived(routePath(page.url.pathname));
	const links = $derived([
		{ href: base, label: 'Rooms', active: current === base },
		// Logged-in guests search from My bookings.
		...(data.account ? [] : [{ href: `${base}/confirmation`, label: 'Find my booking', active: current.startsWith(`${base}/confirmation`) }]),
		{ href: `${base}/account`, label: data.account ? 'My account' : 'Log in', active: current.startsWith(`${base}/account`) }
	]);
</script>

<div class="guest flex min-h-dvh flex-col pb-(--bottom-bar)">
	<nav aria-label="Booking" class="border-b border-slate-200">
		<div class="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 text-sm sm:px-8">
			{#each links as link (link.href)}
				{#if data.account && link.href === `${base}/account`}
					<AccountMenu slug={page.params.property!} active={link.active} />
				{:else}
				<a class="py-3 hover:text-brand-600 {link.active ? 'font-semibold' : 'text-slate-600'}" aria-current={link.active ? 'page' : undefined} href={appPath(link.href)}>{link.label}</a>
				{/if}
			{/each}
		</div>
	</nav>
	{@render children()}
	<SiteFooter name={data.hotelName} />
</div>
