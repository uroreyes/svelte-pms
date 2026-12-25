<script lang="ts">
	import '@fontsource-variable/karla';
	import '@fontsource-variable/newsreader';
	import { page } from '$app/state';
	import { appPath } from '$lib/shared/paths';
	import './guest.css';

	let { children, data } = $props();
	const base = $derived(`/book/${page.params.property}`);
</script>

<div class="guest min-h-dvh">
	<nav aria-label="Booking" class="border-b border-slate-200">
		<div class="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 text-sm sm:px-8">
			<a class="py-3 font-semibold hover:text-brand-600" href={appPath(base)}>Rooms</a>
			<a class="py-3 text-slate-600 hover:text-brand-600" href={appPath(`${base}/confirmation`)}>Find my booking</a>
			<a class="py-3 text-slate-600 hover:text-brand-600" href={appPath(`${base}/account`)}>{data.account ? 'My account' : 'Log in'}</a>
		</div>
	</nav>
	{@render children()}
</div>
