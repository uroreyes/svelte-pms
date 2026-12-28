<script lang="ts">
	import { page } from '$app/state';
	import BookingLookup from '$lib/features/booking-engine/ui/BookingLookup.svelte';
</script>

<svelte:head><title>Find my booking</title></svelte:head>

<main class="mx-auto max-w-lg p-4 sm:p-8">
	<h1 class="mb-4 text-xl font-semibold">Find my booking</h1>
	{#if page.url.searchParams.get('booked') === '1'}
		<p role="status" class="mb-4 text-sm text-emerald-800">Your booking is already confirmed. Enter your last name to view it.</p>
	{/if}
	<BookingLookup slug={page.params.property!} initialCode={page.url.searchParams.get('code') ?? ''} />
</main>
