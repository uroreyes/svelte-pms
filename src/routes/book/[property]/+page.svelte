<script lang="ts">
	import { formatDate } from '$lib/shared/domain/dates';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { createRoomBooking } from '$lib/features/booking-engine/room-booking.svelte';
	import { policyRows, roomPath } from '$lib/features/booking-engine/room';
	import BookingOverlay from '$lib/features/booking-engine/ui/BookingOverlay.svelte';
	import HotelBanner from '$lib/features/booking-engine/ui/HotelBanner.svelte';
	import Icon from '$lib/features/booking-engine/ui/Icon.svelte';
	import PhotoGallery from '$lib/features/booking-engine/ui/PhotoGallery.svelte';
	import RoomCard from '$lib/features/booking-engine/ui/RoomCard.svelte';
	import SectionTitle from '$lib/features/booking-engine/ui/SectionTitle.svelte';
	import StayBar from '$lib/features/booking-engine/ui/StayBar.svelte';
	import { facilityIcon } from '$lib/features/booking-engine/facility-icon';
	import { photoPath } from '$lib/shared/domain/photo';

	let { data } = $props();
	const hotel = $derived(data.hotel);
	const property = $derived(hotel.property);

	// svelte-ignore state_referenced_locally
	const booking = createRoomBooking({
		slug: data.slug,
		today: data.hotel.today,
		roomTypes: data.hotel.roomTypes,
		loggedIn: () => data.account !== null,
		reveal: () => document.getElementById('rooms')?.scrollIntoView()
	});
	const view = $derived(booking.view);

	const heroPhoto = $derived(hotel.photos[0] ?? null);
	/** Short descriptions sit in the opening, long ones get their own section. */
	const shortText = $derived(property.description.length <= 180 ? property.description : '');
	const policies = $derived(policyRows(property));
</script>


<svelte:head><title>{property.name} · Book your stay</title></svelte:head>

<main class="flex-1">
	<section class={['relative', heroPhoto ? 'bg-white' : 'bg-slate-50']}>
		{#if heroPhoto}
			<img src={appPath(photoPath(data.slug, heroPhoto.id))} alt={heroPhoto.alt || property.name} fetchpriority="high" class="h-64 w-full object-cover sm:h-96 lg:absolute lg:inset-0 lg:h-full" />
			<!-- Keeps the words readable on any photo. -->
			<div aria-hidden="true" class="wash absolute inset-0 hidden lg:block"></div>
		{/if}
		<div class={['relative mx-auto flex max-w-6xl flex-col px-4 sm:px-8', heroPhoto ? 'lg:min-h-[min(46rem,94svh)] lg:pt-32' : 'lg:pt-32']}>
			<div class="max-w-xl py-8 lg:my-auto lg:py-6">
				<p class="font-(family-name:--font-script) text-4xl leading-none text-(--bronze) sm:text-5xl">Welcome to</p>
				<h1 class="mt-1 text-4xl text-balance break-words sm:text-5xl lg:text-6xl">{property.name}</h1>
				{#if shortText}<p class="mt-4 max-w-md text-lg text-pretty whitespace-pre-line text-slate-800">{shortText}</p>{/if}
				<div class="mt-6 flex flex-wrap gap-3">
					<a class="btn-primary" href="#rooms">See rooms</a>
					{#if hotel.photos.length > 1}<a class="btn-secondary" href="#photos">View photos</a>{/if}
				</div>
			</div>
			<div id="stay" class="z-10 -mx-4 scroll-mt-4 sm:-mx-8 lg:mx-0 lg:mb-8">
				<StayBar today={hotel.today} bind:stay={booking.stay} maxRooms={Math.max(1, 5 - booking.cart.length)} limits={booking.limits} busy={booking.busy} oncheck={booking.toResults} />
			</div>
		</div>
	</section>

	{#if property.facilities.length}
		<section aria-label="Facilities" class="bg-slate-50">
			<ul class="mx-auto flex max-w-6xl flex-wrap justify-center gap-y-8 px-4 py-10 sm:px-8">
				{#each property.facilities as f, i (i)}
					<li class="flex w-1/2 flex-col items-center gap-3 px-4 text-center sm:w-1/3 lg:w-1/5">
						<Icon name={facilityIcon(f)} class="size-9 text-(--bronze)" />
						<span class="max-w-full font-semibold text-balance break-words">{f}</span>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if hotel.banner}<HotelBanner slug={data.slug} banner={hotel.banner} />{/if}

	{#if property.description && !shortText}
		<p class="mx-auto max-w-3xl px-4 pt-14 font-['Newsreader_Variable',Georgia,serif] text-xl leading-relaxed whitespace-pre-line sm:px-8 sm:text-2xl">{property.description}</p>
	{/if}

	<section id="rooms" aria-labelledby="rooms-title" class="mx-auto max-w-6xl scroll-mt-4 px-4 py-14 sm:px-8 sm:py-16">
		<SectionTitle id="rooms-title" title="Rooms" />
		<div class="mx-auto mt-4 max-w-2xl space-y-3 text-center">
			{#if view}<p class="text-slate-600">Prices for {formatDate(view.checkIn)} to {formatDate(view.checkOut)}, {view.nights} night{view.nights > 1 ? 's' : ''}. <a class="font-semibold text-brand-700 underline underline-offset-4" href="#stay">Change dates</a></p>{/if}
			<ErrorNote error={booking.error} />
			{#if booking.busy && !view}<p role="status" class="text-slate-600">Checking availability…</p>{/if}
			{#if booking.notice}<p role="status" class="rounded bg-amber-50 px-4 py-3 text-amber-900">{booking.notice}</p>{/if}
			{#if view && view.offers.every((o) => !o.bookable)}
				<p role="status" class="text-rose-700">No room can be booked for these dates. <a class="underline underline-offset-4" href="#stay">Choose other dates.</a></p>
			{/if}
		</div>

		<div class="mt-8 flex flex-wrap justify-center gap-6">
			{#each hotel.roomTypes as room (room.id)}
				<RoomCard slug={data.slug} {room} offers={view?.offers.filter((o) => o.roomTypeId === room.id) ?? null} currency={property.currency} href={appPath(roomPath(data.slug, room, hotel.roomTypes))} />
			{/each}
		</div>
		{#if view?.property.taxNotes.length}<p class="mt-6 text-center text-sm text-slate-600">Taxes: {view.property.taxNotes.join(' · ')}</p>{/if}
	</section>

	{#if hotel.photos.length > 1}
		<section id="photos" aria-labelledby="photos-title" class="scroll-mt-4 bg-slate-50 py-14 sm:py-16">
			<div class="mx-auto max-w-7xl space-y-8 px-4 sm:px-8">
				<SectionTitle id="photos-title" title="Around the hotel" />
				<!-- The first photo is the opening. -->
				<PhotoGallery slug={data.slug} photos={hotel.photos.slice(1)} name={property.name} variant="hotel" />
			</div>
		</section>
	{/if}

	{#if policies.length || property.address}
		<section aria-labelledby="know-title" class="mx-auto max-w-6xl px-4 py-14 sm:px-8 sm:py-16">
			<SectionTitle id="know-title" title="Before you arrive" />
			<div class="mt-10 grid gap-x-12 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
				{#each [...policies, ...(property.address ? [['Location', property.address]] : [])] as [title, text] (title)}
					<div class="min-w-0">
						<h3 class="text-xl">{title}</h3>
						<p class="mt-1 break-words whitespace-pre-line text-slate-700">{text}</p>
					</div>
				{/each}
			</div>
		</section>
	{/if}
</main>

<BookingOverlay {booking} hotelName={property.name} currency={property.currency} mailEnabled={data.mailEnabled} />

<style>
	.wash {
		background:
			linear-gradient(to bottom, rgb(254 253 251 / 0.92) 0, rgb(254 253 251 / 0.86) 5rem, transparent 10rem),
			linear-gradient(to right, rgb(254 253 251 / 0.93) 0, rgb(254 253 251 / 0.86) 32%, transparent 64%);
	}
</style>
