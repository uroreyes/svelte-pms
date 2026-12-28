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
	<main class="min-h-[calc(100dvh-3rem)] bg-slate-50">
		<div class="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-8 sm:py-10">
			<div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
				<div>
					<h1 class="text-3xl sm:text-4xl">Hello, {data.account.firstName}</h1>
					<p class="break-all text-slate-600">{data.account.email}</p>
				</div>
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
								<div class="min-w-0 flex-1 space-y-4 p-5">
									<ul class="space-y-1">
										{#each b.rooms as room, i (i)}
											<li class="flex items-center justify-between gap-3"><h3 class="min-w-0 text-lg break-words">{room.roomTypeName}</h3><StatusBadge status={room.status} label={room.status === 'PENDING' ? 'AWAITING PAYMENT' : undefined} /></li>
										{/each}
									</ul>
									<dl class="flex flex-wrap gap-x-10 gap-y-3">
										<div><dt class="text-slate-500">Check-in</dt><dd class="text-base font-semibold">{formatDate(b.checkIn)}</dd></div>
										<div><dt class="text-slate-500">Check-out</dt><dd class="text-base font-semibold">{formatDate(b.checkOut)}</dd></div>
										<div><dt class="text-slate-500">Stay</dt><dd class="text-base">{nights} night{nights === 1 ? '' : 's'}</dd></div>
									</dl>
									<div class="flex flex-wrap items-baseline justify-between gap-3 border-t border-slate-200 pt-3">
										<p class="text-slate-600">Booking code <span class="font-mono font-semibold text-slate-900">{b.confirmationCode}</span></p>
										<p class="text-slate-600">Total <span class="text-xl font-semibold text-slate-900">{formatMoney(b.totalCents, currency)}</span></p>
									</div>
									{#if b.rooms.some((room) => room.status === 'PENDING')}
										<p class="flex flex-wrap items-center gap-x-2 text-amber-800">
											<span class="font-semibold">Awaiting payment confirmation</span>
											<a class="underline" href={appPath(`/book/${data.slug}/confirmation?code=${encodeURIComponent(b.confirmationCode)}`)}>Payment instructions</a>
										</p>
									{/if}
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
	<main class="grid min-h-[calc(100dvh-3rem)] lg:grid-cols-2">
		<div class="flex flex-col justify-center p-4 py-8 sm:p-8">
			<div class="mx-auto w-full max-w-sm space-y-4">
				<p class="font-semibold text-brand-700">{data.hotel.property.name}</p>
				{#if data.next}<p class="text-sm text-slate-600">Log in to finish your booking.</p>{/if}
				<HeldCountdown slug={data.slug} />
				<AuthPanels slug={data.slug} mailEnabled={data.mailEnabled} titleTag="h1" next={data.next} />
			</div>
		</div>

		<!-- shortcut: static sample promo, shown to real guests; replace or remove before launch (make it editable in Setup if it changes often). -->
		<aside aria-label="Sample promotion" class="relative isolate flex min-h-96 flex-col justify-end overflow-hidden bg-brand-700 p-6 text-white sm:p-10 lg:order-first">
			{#if photo}
				<img src={appPath(photoPath(data.slug, photo.id))} alt={photo.alt || data.hotel.property.name} class="absolute inset-0 -z-20 h-full w-full object-cover" />
				<div class="absolute inset-0 -z-10 bg-gradient-to-t from-slate-950/90 via-slate-950/60 to-slate-950/10"></div>
			{/if}
			<div class="max-w-md space-y-3">
				<p class="inline-block rounded-sm border border-white/60 px-2 py-0.5 text-xs">Sample promo · not an active offer</p>
				<h2 class="text-3xl leading-tight text-balance sm:text-4xl">Stay three nights by the harbor, breakfast on us</h2>
				<p>A slower morning, included with longer stays at {data.hotel.property.name}.</p>
				<a class="inline-flex min-h-11 items-center rounded-sm bg-white px-5 text-sm font-semibold text-brand-700 hover:bg-brand-50" href={appPath(`/book/${data.slug}#rooms`)}>See rooms</a>
				<ul class="space-y-1 border-t border-white/30 pt-3 text-sm">
					<li>Your bookings in one place</li>
					<li>Checkout with your name and email filled in</li>
					<li>Rooms held while you finish</li>
				</ul>
			</div>
		</aside>
	</main>
{/if}
