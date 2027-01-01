<!-- Search results: the rooms that can be booked for the chosen stay. -->
<script lang="ts">
	import { formatDate } from '$lib/shared/domain/dates';
	import { photoPath } from '$lib/shared/domain/photo';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { partyText, roomFacts, roomPath } from '$lib/features/booking-engine/room';
	import { createRoomBooking } from '$lib/features/booking-engine/room-booking.svelte';
	import BookingOverlay from '$lib/features/booking-engine/ui/BookingOverlay.svelte';
	import RateList from '$lib/features/booking-engine/ui/RateList.svelte';
	import StayBar from '$lib/features/booking-engine/ui/StayBar.svelte';
	import { availableRooms, stepPath } from '$lib/features/booking-engine/wizard';

	let { data } = $props();
	const hotel = $derived(data.hotel);
	const property = $derived(hotel.property);

	// svelte-ignore state_referenced_locally
	const booking = createRoomBooking({
		slug: data.slug,
		today: data.hotel.today,
		roomTypes: data.hotel.roomTypes,
		loggedIn: () => data.account !== null,
		reveal(focus) {
			const summary = document.getElementById('results');
			if (focus) summary?.focus({ preventScroll: true });
			summary?.scrollIntoView({ block: 'nearest' });
		}
	});
	const view = $derived(booking.view);
	const results = $derived(availableRooms(hotel.roomTypes, view?.offers ?? []));
	const cartFull = $derived(booking.cart.length >= 5);
</script>

<svelte:head><title>Available rooms · {property.name}</title></svelte:head>

<main class="mx-auto w-full max-w-6xl flex-1 px-4 pt-3 pb-14 sm:px-8 sm:pb-16">
	<a class="inline-flex min-h-11 items-center text-sm text-brand-700 underline-offset-4 hover:underline" href={appPath(stepPath(data.slug, 'hotel'))}>← Hotel page</a>
	<h1 class="text-4xl text-balance sm:text-5xl">Available rooms</h1>
	<div id="stay" class="-mx-4 mt-6 scroll-mt-4 sm:-mx-8 lg:mx-0">
		<StayBar today={hotel.today} bind:stay={booking.stay} maxRooms={Math.max(1, 5 - booking.cart.length)} limits={booking.limits} busy={booking.busy} oncheck={booking.checkStay} />
	</div>

	<div id="results" tabindex="-1" class="mt-6 scroll-my-4 space-y-3 outline-none">
		<ErrorNote error={booking.error} />
		{#if booking.notice}<p role="status" class="rounded bg-amber-50 px-4 py-3 text-amber-900">{booking.notice}</p>{/if}
		<div role="status">
			{#if view && results.length}
				<p><span class="font-semibold">{results.length} room type{results.length > 1 ? 's' : ''} available</span> from {formatDate(view.checkIn)} to {formatDate(view.checkOut)}, {view.nights} night{view.nights > 1 ? 's' : ''}, for {partyText(view.party.adults, view.party.children, 1)}.</p>
				<p class="text-sm text-slate-600">Room rates are per night for one room, before taxes.</p>
			{:else if view}
				<p class="text-lg">No rooms are available from {formatDate(view.checkIn)} to {formatDate(view.checkOut)} for {partyText(view.party.adults, view.party.children, 1)}.</p>
				<p class="text-slate-600">Try other dates or fewer guests per room.</p>
			{:else if booking.busy}
				<p class="text-slate-600">Checking availability…</p>
			{/if}
		</div>
		{#if cartFull}<p class="text-sm text-slate-600">One booking can hold up to 5 rooms.</p>{/if}
	</div>

	<div class={['mt-6 space-y-6 transition-opacity', booking.busy && view && 'opacity-60']} aria-busy={booking.busy}>
		{#each results as { room, offers } (room.id)}
			{@const photo = room.photos[0]}
			{@const href = appPath(roomPath(data.slug, room, hotel.roomTypes))}
			<article class={['card grid overflow-hidden', photo && 'md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]']}>
				{#if photo}<a {href} tabindex="-1" aria-hidden="true" class="relative block"><img src={appPath(photoPath(data.slug, photo.id))} alt={photo.alt || room.name} loading="lazy" class="aspect-3/2 w-full bg-slate-200 object-cover md:absolute md:inset-0 md:aspect-auto md:h-full" /></a>{/if}
				<div class="min-w-0 p-5 sm:p-6">
					<h2 class="text-2xl break-words"><a class="underline-offset-4 hover:underline" {href}>{room.name}</a></h2>
					<p class="mt-1 text-sm text-slate-600">{roomFacts(room)}</p>
					{#if offers[0]?.fewLeft}<p class="mt-1 text-sm font-semibold text-amber-800">Only {offers[0].fewLeft} left</p>{/if}
					{#if room.description}<p class="mt-3 line-clamp-3 break-words text-slate-700">{room.description}</p>{/if}
					{#if room.amenities.length}<p class="mt-2 text-sm break-words text-slate-600">{room.amenities.join(' · ')}</p>{/if}
					<a class="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline underline-offset-4" aria-label="View details: {room.name}" {href}>View details</a>
					<RateList {offers} currency={property.currency} disabled={cartFull || booking.busy} onbook={booking.openPicker} />
				</div>
			</article>
		{/each}
	</div>
	{#if results.length && view?.property.taxNotes.length}<p class="mt-6 text-sm text-slate-600">Taxes: {view.property.taxNotes.join(' · ')}</p>{/if}
</main>

<BookingOverlay {booking} hotelName={property.name} currency={property.currency} mailEnabled={data.mailEnabled} />
