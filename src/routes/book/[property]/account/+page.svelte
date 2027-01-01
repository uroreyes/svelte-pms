<script lang="ts">
	import { photoPath } from '$lib/shared/domain/photo';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { enhance } from '$app/forms';
	import { diffDays, formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';
	import AuthPanels from '$lib/features/booking-engine/ui/AuthPanels.svelte';
	import BookingLookup from '$lib/features/booking-engine/ui/BookingLookup.svelte';
	import Tabs from '$lib/features/booking-engine/ui/Tabs.svelte';
	import HeldCountdown from '$lib/features/booking-engine/ui/HeldCountdown.svelte';
	import PageBand from '$lib/features/booking-engine/ui/PageBand.svelte';
	import StatusBadge from '$lib/shared/ui/StatusBadge.svelte';
	import { stepPath } from '$lib/features/booking-engine/wizard';

	let { data, form } = $props();
	let pending = $state(false);
	const tabs = [
		{ id: 'mine', label: 'My bookings' },
		{ id: 'find', label: 'Find another booking' }
	] as const;
	let tab = $state<(typeof tabs)[number]['id']>('mine');
	const roomPhoto = (name: string) => {
		const photo = data.hotel.roomTypes.find((t) => t.name === name)?.photos[0];
		return photo ? appPath(photoPath(data.slug, photo.id)) : null;
	};

	const submit: SubmitFunction = () => {
		pending = true;
		return async ({ update }) => {
			await update();
			pending = false;
		};
	};
</script>

{#snippet failure(action: string)}
	{#if form?.action === action && !form.done}
		<p role="alert" class="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{form.message}</p>
	{/if}
{/snippet}

<svelte:head><title>{data.account ? 'My account' : 'Log in'} · {data.hotel.property.name}</title></svelte:head>

{#if data.account}
	<main class="flex-1 bg-slate-50">
		<PageBand title="Hello, {data.account.firstName}" text={data.account.email} image={data.hotel.photos[0] ? appPath(photoPath(data.slug, data.hotel.photos[0].id)) : null} />
		<div class="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-8 sm:py-10">
			<div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 not-has-[p,a]:hidden">
				<!-- Remounted on login/logout, so a cleared draft drops its countdown. -->
				{#key data.account.email}<div class="text-sm"><HeldCountdown slug={data.slug} /></div>{/key}
				{#if data.next}<a class="btn-primary" href={appPath(stepPath(data.slug, data.next))}>Continue to checkout</a>{/if}
			</div>

			{#if data.mailEnabled && !data.account.emailVerified}
				<form method="POST" action="?/resend" use:enhance={submit} class="flex flex-wrap items-center justify-between gap-3 rounded bg-amber-50 px-4 py-3 text-sm text-amber-900">
					<p>Confirm your email with the link we send to this address.</p>
					<button class="btn-secondary" disabled={pending}>{pending ? 'Sending…' : 'Resend link'}</button>
					<div class="w-full empty:hidden">
						{@render failure('resend')}
						{#if form?.action === 'resend' && form.done}<p role="status" class="text-emerald-800">{form.message}</p>{/if}
					</div>
				</form>
			{/if}

			<Tabs label="Booking sections" {tabs} bind:active={tab} />

			<section aria-label="My bookings" class="space-y-3" hidden={tab !== 'mine'}>
				{#if !data.mine}
					<p role="alert" class="text-sm text-rose-800">Your bookings could not be loaded. Refresh the page to try again.</p>
				{:else if data.mine.bookings.length === 0}
					<div class="card space-y-3 p-6 text-sm">
						<p class="text-slate-600">No bookings yet. Rooms you book while logged in are listed here.</p>
						<a class="btn-primary" href={appPath(`/book/${data.slug}`)}>See rooms</a>
					</div>
				{:else}
					{@const currency = data.mine.currency}
					<ul class="space-y-4 text-sm">
						{#each data.mine.bookings as b (b.confirmationCode)}
							{@const image = roomPhoto(b.rooms[0]?.roomTypeName ?? '')}
							{@const nights = diffDays(b.checkIn, b.checkOut)}
							<li class="card overflow-hidden sm:flex">
								{#if image}<img src={image} alt={b.rooms[0]?.roomTypeName ?? ''} loading="lazy" class="h-40 w-full object-cover sm:h-auto sm:w-56 sm:shrink-0" />{/if}
								<div class="flex min-w-0 flex-1 flex-col">
									<div class="space-y-4 p-5">
										<div>
											<h2 class="text-xl sm:text-2xl"><span class="whitespace-nowrap">{formatDate(b.checkIn)}</span> to <span class="whitespace-nowrap">{formatDate(b.checkOut)}</span></h2>
											<p class="text-slate-600">{nights} night{nights === 1 ? '' : 's'}, booking code <span class="font-mono font-semibold text-slate-900">{b.confirmationCode}</span></p>
										</div>
										<ul class="divide-y divide-slate-100">
											{#each b.rooms as room, i (i)}
												<li class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2"><h3 class="min-w-0 text-lg break-words">{room.roomTypeName}</h3><StatusBadge status={room.status} label={room.status === 'PENDING' ? 'AWAITING PAYMENT' : undefined} /></li>
											{/each}
										</ul>
									</div>
									<div class="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-3">
										<p class="text-slate-600">Total <span class="text-xl font-semibold text-slate-900 tabular-nums">{formatMoney(b.totalCents, currency)}</span></p>
										{#if b.rooms.some((room) => room.status === 'PENDING')}
											<a class="btn-primary" href={appPath(`/book/${data.slug}/confirmation?code=${encodeURIComponent(b.confirmationCode)}`)}>Payment instructions</a>
										{/if}
									</div>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			<section aria-label="Find another booking" class="space-y-3" hidden={tab !== 'find'}>
				<p class="text-sm text-slate-600">For a booking that is not under My bookings, enter its confirmation code. Change the last name if it was booked under another one.</p>
				<BookingLookup slug={data.slug} initialLastName={data.account.lastName} />
			</section>
		</div>
	</main>
{:else}
	{@const photo = data.hotel.photos[1] ?? data.hotel.photos[0]}
	<main class={['grid flex-1', photo ? 'lg:grid-cols-2' : 'bg-slate-50']}>
		<div class="flex flex-col items-center justify-center px-4 py-10 sm:px-8">
			<div class="w-full max-w-md space-y-5">
				<div class="text-center">
					<p class="font-semibold text-brand-700">{data.hotel.property.name}</p>
					{#if data.hotel.property.address}<p class="text-sm text-slate-600">{data.hotel.property.address}</p>{/if}
				</div>
				{#if data.next}<p class="text-center text-sm text-slate-600">Log in to finish your booking.</p>{/if}
				<HeldCountdown slug={data.slug} />
				<div class="card p-5 sm:p-8">
					<AuthPanels slug={data.slug} mailEnabled={data.mailEnabled} titleTag="h1" next={data.next} />
				</div>
				<div class="space-y-2 text-center text-sm text-slate-600">
					<p>An account keeps your bookings in one place and fills in your details at checkout.</p>
					<p>Booked without one? <a class="inline-block py-2 font-semibold text-brand-700 hover:underline" href={appPath(`/book/${data.slug}/confirmation`)}>Find my booking</a></p>
				</div>
			</div>
		</div>

		{#if photo}
			<div class="relative hidden lg:order-first lg:block">
				<img src={appPath(photoPath(data.slug, photo.id))} alt={photo.alt || data.hotel.property.name} class="absolute inset-0 h-full w-full object-cover" />
			</div>
		{/if}
	</main>
{/if}
