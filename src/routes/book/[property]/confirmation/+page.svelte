<script lang="ts">
	import { page } from '$app/state';
	import BookingLookup from '$lib/features/booking-engine/ui/BookingLookup.svelte';

	import PageBand from '$lib/features/booking-engine/ui/PageBand.svelte';

	let paying = $state(false);
</script>

<svelte:head><title>Find my booking</title></svelte:head>

<main class="flex-1 bg-slate-50">
	{#if !paying}<PageBand title="Find my booking" text="Enter the confirmation code from your booking and the last name it was made under." />{/if}
	<div class={['mx-auto w-full px-4 py-6 sm:px-8 sm:py-10', paying ? 'max-w-6xl' : 'max-w-lg']}>
	{#if !paying}
		{#if page.url.searchParams.get('booked') === '1'}
			<p role="status" class="mb-4 text-sm text-emerald-800">You already made this booking. Enter your last name to view it.</p>
		{/if}
	{/if}
	<BookingLookup
		slug={page.params.property!}
		initialCode={page.url.searchParams.get('code') ?? ''}
		initialLastName={page.data.account?.lastName ?? ''}
		titleTag="h1"
		bind:paying
	/>
	</div>
</main>
