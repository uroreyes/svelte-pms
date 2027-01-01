<script lang="ts">
	import { formatDate } from '$lib/shared/domain/dates';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { createRoomBooking } from '$lib/features/booking-engine/room-booking.svelte';
	import { partyText, policyRows, roomFacts, roomPath } from '$lib/features/booking-engine/room';
	import BookingOverlay from '$lib/features/booking-engine/ui/BookingOverlay.svelte';
	import Icon from '$lib/features/booking-engine/ui/Icon.svelte';
	import PhotoGallery from '$lib/features/booking-engine/ui/PhotoGallery.svelte';
	import RateList from '$lib/features/booking-engine/ui/RateList.svelte';
	import RoomCard from '$lib/features/booking-engine/ui/RoomCard.svelte';
	import SectionTitle from '$lib/features/booking-engine/ui/SectionTitle.svelte';
	import { stepPath } from '$lib/features/booking-engine/wizard';

	let { data } = $props();
	const room = $derived(data.room);
	const property = $derived(data.hotel.property);

	// svelte-ignore state_referenced_locally
	const booking = createRoomBooking({
		slug: data.slug,
		today: data.hotel.today,
		roomTypes: data.hotel.roomTypes,
		loggedIn: () => data.account !== null,
		reveal: () => document.getElementById('rates-title')?.scrollIntoView({ block: 'nearest' })
	});
	const view = $derived(booking.view);
	const offersOf = (id: string) => view?.offers.filter((o) => o.roomTypeId === id) ?? null;
	const offers = $derived(offersOf(room.id));
	const cartFull = $derived(booking.cart.length >= 5);
	const policies = $derived(policyRows(property));
	const others = $derived(data.hotel.roomTypes.filter((r) => r.id !== room.id));
	/** Back to the search the guest came from, if any. */
	const allRooms = $derived(booking.draft.datesPicked ? appPath(stepPath(data.slug, 'rooms')) : `${appPath(stepPath(data.slug, 'hotel'))}#rooms`);
</script>

<svelte:head><title>{room.name} · {property.name}</title></svelte:head>

<main class="flex-1">
	<div class="mx-auto max-w-6xl px-4 pt-3 pb-14 sm:px-8 sm:pb-16">
		<a class="inline-flex min-h-11 items-center text-sm text-brand-700 underline-offset-4 hover:underline" href={allRooms}>← {booking.draft.datesPicked ? 'Available rooms' : 'All rooms'}</a>
		<!-- Another room starts at its first photo. -->
		{#key room.id}<PhotoGallery slug={data.slug} photos={room.photos} name={room.name} variant="room" />{/key}

		<div class="mt-6 grid items-start gap-x-12 gap-y-8 lg:mt-8 lg:grid-cols-[minmax(0,1fr)_25rem] lg:grid-rows-[auto_1fr]">
			<div class="min-w-0">
				<h1 class="text-4xl text-balance break-words sm:text-5xl">{room.name}</h1>
				<p class="mt-2 text-slate-600">{roomFacts(room)}</p>
				{#if room.description}<p class="mt-5 max-w-prose text-lg text-pretty break-words whitespace-pre-line">{room.description}</p>{/if}
			</div>

			<section id="rates" aria-labelledby="rates-title" class="card min-w-0 scroll-mt-4 lg:sticky lg:top-6 lg:row-span-2">
				<!-- Read-only: "Book now" opens the calendar and guest picker. -->
				<dl class="grid grid-cols-2 gap-x-4 gap-y-4 rounded-t-[0.45rem] bg-brand-600 p-5 text-white">
					{#each [['Check in', formatDate(booking.stay.checkIn)], ['Check out', formatDate(booking.stay.checkOut)]] as [label, date] (label)}
						<div class="flex items-center gap-3">
							<Icon name="calendar" class="size-6 shrink-0 text-(--sand)" />
							<div class="min-w-0"><dt class="text-xs text-brand-100">{label}</dt><dd class="font-semibold">{date}</dd></div>
						</div>
					{/each}
					<div class="col-span-2 flex items-center gap-3">
						<Icon name="guests" class="size-6 shrink-0 text-(--sand)" />
						<div class="min-w-0"><dt class="text-xs text-brand-100">Guests and rooms</dt><dd class="font-semibold">{partyText(booking.stay.adults, booking.stay.children, booking.cart.length || booking.stay.rooms)}</dd></div>
					</div>
				</dl>
				<div class="p-5">
					<h2 id="rates-title" class="scroll-mt-4 text-2xl">Rates</h2>
					<div class="mt-1 space-y-2 text-sm">
						{#if view}<p class="text-slate-600">Room rates are per night for one room, before taxes. Press Book now to change dates or guests.</p>{/if}
						<ErrorNote error={booking.error} />
						{#if booking.busy && !view}<p role="status" class="text-slate-600">Checking availability…</p>{/if}
						{#if booking.notice}<p role="status" class="rounded bg-amber-50 px-3 py-2 text-amber-900">{booking.notice}</p>{/if}
						{#if offers?.[0]?.fewLeft}<p class="font-semibold text-amber-800">Only {offers[0].fewLeft} left</p>{/if}
					</div>
					{#if offers}
						<RateList {offers} currency={property.currency} disabled={cartFull} onbook={booking.openPicker} />
						{#if cartFull}<p class="mt-3 text-sm text-slate-600">One booking can hold up to 5 rooms.</p>{/if}
					{/if}
				</div>
			</section>

			{#if room.amenities.length || policies.length}
				<div class="min-w-0 space-y-10">
					{#if room.amenities.length}
						<section aria-labelledby="amenities-title">
							<h2 id="amenities-title" class="text-2xl">In the room</h2>
							<ul class="mt-3 grid list-disc gap-x-8 gap-y-2 pl-5 marker:text-(--bronze) sm:grid-cols-2">
								{#each room.amenities as a, i (i)}<li class="break-words">{a}</li>{/each}
							</ul>
						</section>
					{/if}
					{#if policies.length}
						<section aria-labelledby="policies-title">
							<h2 id="policies-title" class="text-2xl">Good to know</h2>
							<dl class="mt-3 divide-y divide-slate-200 border-y border-slate-200">
								{#each policies as [title, text] (title)}
									<div class="grid gap-1 py-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
										<dt class="font-semibold">{title}</dt>
										<dd class="break-words whitespace-pre-line text-slate-700">{text}</dd>
									</div>
								{/each}
							</dl>
						</section>
					{/if}
				</div>
			{/if}
		</div>
	</div>

	{#if others.length}
		<section aria-labelledby="others-title" class="bg-slate-50 py-14 sm:py-16">
			<div class="mx-auto max-w-6xl px-4 sm:px-8">
				<SectionTitle id="others-title" title="Other rooms" />
				<div class="mt-8 flex flex-wrap justify-center gap-6">
					{#each others as r (r.id)}
						<RoomCard slug={data.slug} room={r} offers={offersOf(r.id)} currency={property.currency} href={appPath(roomPath(data.slug, r, data.hotel.roomTypes))} />
					{/each}
				</div>
			</div>
		</section>
	{/if}
</main>

<BookingOverlay {booking} hotelName={property.name} currency={property.currency} mailEnabled={data.mailEnabled} />
