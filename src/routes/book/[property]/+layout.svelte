<script lang="ts">
	import '@fontsource-variable/karla';
	import '@fontsource-variable/newsreader';
	// Latin only: the tiny latin-ext file would be inlined as data:, which the CSP blocks.
	import '@fontsource/sacramento/latin-400.css';
	import { page } from '$app/state';
	import { appPath, routePath } from '$lib/shared/paths';
	import AccountMenu from '$lib/features/booking-engine/ui/AccountMenu.svelte';
	import SiteFooter from '$lib/features/booking-engine/ui/SiteFooter.svelte';
	import './guest.css';

	let { children, data } = $props();
	const base = $derived(`/book/${page.params.property}`);
	const current = $derived(routePath(page.url.pathname));
	const onHotel = $derived(current === base);
	const onResults = $derived(current === `${base}/rooms`);
	const onRoom = $derived(current.startsWith(`${base}/rooms/`));
	/** Nothing to wander off to while paying. */
	const onCheckout = $derived(current === `${base}/checkout`);
	const links = $derived([
		{ href: base, label: 'Rooms', hash: '#rooms', active: onHotel || onResults || onRoom },
		// Logged-in guests search from My bookings.
		...(data.account ? [] : [{ href: `${base}/confirmation`, label: 'Find my booking', hash: '', active: current.startsWith(`${base}/confirmation`) }]),
		{ href: `${base}/account`, label: data.account ? 'My account' : 'Log in', hash: '', active: current.startsWith(`${base}/account`) }
	]);
</script>

<div class="guest flex min-h-dvh flex-col pb-(--bottom-bar)">
	<!-- On the hotel page the header lies on the photo; the page brightens the photo under it. -->
	<header class={['z-20 text-brand-700', onHotel ? 'border-b border-slate-200 lg:absolute lg:inset-x-0 lg:top-0 lg:border-0' : 'border-b border-slate-200']}>
		<div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 px-4 sm:px-8 lg:min-h-20 lg:flex-nowrap">
			<a class="min-w-0 flex-1 py-3 font-['Newsreader_Variable',Georgia,serif] text-xl leading-tight font-medium text-balance sm:text-2xl" href={appPath(base)}>{data.site.name}</a>
			<nav aria-label="Booking" class="order-last flex w-full items-center justify-between gap-x-8 text-[0.9375rem] lg:order-none lg:w-auto">
				{#each links as link (link.href)}
					{#if data.account && link.href === `${base}/account`}
						<AccountMenu slug={page.params.property!} active={link.active} />
					{:else if !(onCheckout && link.hash)}
						<a class="flex min-h-11 items-center border-b-2 hover:border-(--bronze) {link.active ? 'border-(--bronze) font-semibold' : 'border-transparent'}" aria-current={link.active && !onRoom && !onResults ? 'page' : undefined} href={appPath(link.href) + link.hash}>{link.label}</a>
					{/if}
				{/each}
			</nav>
			{#if !onCheckout}<a class="btn-primary shrink-0" href={onRoom ? '#rates' : onResults ? '#stay' : `${appPath(base)}#stay`}>Book now</a>{/if}
		</div>
	</header>
	{@render children()}
	<SiteFooter slug={page.params.property!} site={data.site} loggedIn={data.account !== null} />
</div>
