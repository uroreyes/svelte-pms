<script lang="ts">
	import { page } from '$app/state';
	import BookingLookup from '$lib/features/booking-engine/ui/BookingLookup.svelte';

	let paying = $state(false);
</script>

<svelte:head><title>Find my booking</title></svelte:head>

<main class={['mx-auto w-full p-4 sm:p-8', paying ? 'max-w-5xl' : 'max-w-lg']}>
	{#if !paying}
		<h1 class="mb-4 text-xl font-semibold">Find my booking</h1>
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
</main>
