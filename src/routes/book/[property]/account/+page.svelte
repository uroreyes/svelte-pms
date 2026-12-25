<script lang="ts">
	import { photoPath } from '$lib/shared/domain/photo';
	import { onMount } from 'svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { formatDate } from '$lib/shared/domain/dates';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import StatusBadge from '$lib/shared/ui/StatusBadge.svelte';
	import { holdCart } from '$lib/features/booking-engine/hold-rooms/hold-cart';
	import HoldTimer from '$lib/features/booking-engine/ui/HoldTimer.svelte';
	import { clearDone, clearDraft, loadDraft, stepPath } from '$lib/features/booking-engine/wizard';

	let { data, form } = $props();
	let pending = $state(false);
	let holdError = $state<ApiError | null>(null);
	/** When the room hold ends, on this browser's clock. */
	let deadline = $state<number | null>(null);
	let left = false;

	onMount(() => {
		void hold();
		return () => (left = true);
	});

	/** Show the countdown of the rooms already picked. Also runs on Refresh after the hold expired. */
	/** The hold had run out and was taken again (page reloaded after expiry). */
	let renewed = $state(false);

	async function hold() {
		const { holdId, checkIn, checkOut, rooms } = loadDraft(data.slug);
		if (!holdId || !checkIn || !checkOut || rooms.length === 0) return;
		holdError = null;
		deadline = null;
		renewed = false;
		const r = await holdCart(data.slug, holdId, checkIn, checkOut, rooms);
		if (left) return;
		if (!r.ok) {
			holdError = r.error.code === 'CONFLICT' ? { ...r.error, message: 'Your rooms are no longer held. Choose them again on the hotel page.' } : r.error;
		} else if (r.data.bookedCode) {
			clearDraft(data.slug);
			await goto(appPath(`/book/${data.slug}/confirmation?code=${encodeURIComponent(r.data.bookedCode)}&booked=1`), { replaceState: true });
		} else if (r.data.expiresInSeconds !== null) {
			renewed = r.data.renewed;
			deadline = Date.now() + r.data.expiresInSeconds * 1000;
		}
	}

	const submit: SubmitFunction = () => {
		pending = true;
		return async ({ update }) => {
			await update();
			pending = false;
		};
	};

	// Shared computers: the next guest must not see this one's details.
	const logout: SubmitFunction = () => {
		pending = true;
		return async ({ result, update }) => {
			if (result.type === 'redirect') {
				clearDraft(data.slug);
				clearDone(data.slug);
				deadline = null;
				holdError = null;
			}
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

<main class="mx-auto max-w-5xl space-y-6 p-4 sm:p-8">
	<div class="space-y-1">
		<h1 class="text-2xl font-semibold">{data.account ? 'My account' : 'Log in or create an account'}</h1>
		{#if !data.account && data.next}<p class="text-sm text-slate-600">You need an account to finish your booking.</p>{/if}
		<HoldTimer {deadline} onrefresh={hold} />
		{#if renewed}<p role="status" class="text-sm text-amber-800">Your session had expired. Your rooms are held again.</p>{/if}
	</div>
	<ErrorNote error={holdError} />

	{#if data.account}
		<section class="card space-y-3 p-4 text-sm">
			<div>
				<p class="font-semibold break-words">{data.account.firstName} {data.account.lastName}</p>
				<p class="break-words text-slate-600">{data.account.email}</p>
			</div>
			{#if data.mailEnabled && !data.account.emailVerified}
				<form method="POST" action="?/resend" use:enhance={submit} class="space-y-2">
					<p>Confirm your email with the link we send to this address.</p>
					{@render failure('resend')}
					{#if form?.action === 'resend' && form.done}<p role="status" class="text-emerald-800">{form.message}</p>{/if}
					<button class="btn-secondary" disabled={pending}>Resend</button>
				</form>
			{/if}
			<div class="flex flex-wrap items-center gap-3">
				{#if data.next}<a class="btn-primary" href={appPath(stepPath(data.slug, data.next))}>Continue to checkout</a>{/if}
				<form method="POST" action="?/logout" use:enhance={logout}>
					<button class="btn-secondary" disabled={pending}>Log out</button>
				</form>
			</div>
			{@render failure('logout')}
		</section>

		<section class="space-y-3">
			<h2 class="font-semibold">My bookings</h2>
			{#if !data.mine}
				<p role="alert" class="text-sm text-rose-800">Your bookings could not be loaded. Refresh the page to try again.</p>
			{:else if data.mine.bookings.length === 0}
				<p class="text-sm text-slate-600">No bookings yet. Rooms you book while logged in are listed here.</p>
			{:else}
				{@const currency = data.mine.currency}
				<ul class="space-y-3 text-sm">
					{#each data.mine.bookings as b (b.confirmationCode)}
						<li class="card space-y-2 p-4">
							<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
								<p class="font-mono font-semibold">{b.confirmationCode}</p>
								<p>{formatDate(b.checkIn)} → {formatDate(b.checkOut)}</p>
							</div>
							<ul class="space-y-1">
								{#each b.rooms as room, i (i)}
									<li class="flex items-center justify-between gap-3"><span class="min-w-0 break-words">{room.roomTypeName}</span><StatusBadge status={room.status} /></li>
								{/each}
							</ul>
							<p class="text-right">Total <b>{formatMoney(b.totalCents, currency)}</b></p>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{:else}
		<div class="grid items-start gap-4 md:grid-cols-2">
			<form method="POST" action="?/login" use:enhance={submit} class="card space-y-3 p-4">
				<h2 class="font-semibold">Log in</h2>
				{@render failure('login')}
				<input type="hidden" name="next" value={data.next ?? ''} />
				<div>
					<label class="label" for="l-em">Email</label>
					<input class="input" id="l-em" name="email" type="email" autocomplete="email" required maxlength="254" value={form?.email ?? ''} />
				</div>
				<div>
					<label class="label" for="l-pw">Password</label>
					<input class="input" id="l-pw" name="password" type="password" autocomplete="current-password" required maxlength="200" />
				</div>
				<button class="btn-primary w-full" disabled={pending}>Log in</button>
				{#if data.mailEnabled}
					<p class="text-sm"><a class="text-brand-700 hover:underline" href={appPath(`/book/${data.slug}/account/reset`)}>Forgot password?</a></p>
				{/if}
			</form>

			<form method="POST" action="?/signup" use:enhance={submit} class="card space-y-3 p-4">
				<h2 class="font-semibold">Create account</h2>
				{@render failure('signup')}
				<input type="hidden" name="next" value={data.next ?? ''} />
				<div class="grid gap-3 sm:grid-cols-2">
					<div>
						<label class="label" for="s-fn">First name</label>
						<input class="input" id="s-fn" name="firstName" autocomplete="given-name" required maxlength="60" pattern=".*\S.*" title="Enter a name" />
					</div>
					<div>
						<label class="label" for="s-ln">Last name</label>
						<input class="input" id="s-ln" name="lastName" autocomplete="family-name" required maxlength="60" pattern=".*\S.*" title="Enter a name" />
					</div>
				</div>
				<div>
					<label class="label" for="s-em">Email</label>
					<input class="input" id="s-em" name="email" type="email" autocomplete="email" required maxlength="254" />
				</div>
				<div>
					<label class="label" for="s-pw">Password (at least 8 characters)</label>
					<input class="input" id="s-pw" name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="200" />
				</div>
				<button class="btn-primary w-full" disabled={pending}>Create account</button>
			</form>
		</div>

		{@const photo = data.hotel.photos[1] ?? data.hotel.photos[0]}
		<!-- shortcut: static sample promo, shown to real guests; replace or remove before launch (make it editable in Setup if it changes often). -->
		<aside aria-label="Sample promotion" class="grid overflow-hidden rounded bg-brand-700 text-white md:grid-cols-2">
			<div class="space-y-3 p-6 sm:p-8">
				<p class="inline-block rounded-sm border border-white/60 px-2 py-0.5 text-xs">Sample promo · not an active offer</p>
				<h2 class="text-3xl leading-tight text-balance sm:text-4xl">Stay three nights by the harbor, breakfast on us</h2>
				<p class="text-brand-100">A slower morning, included with longer stays at {data.hotel.property.name}.</p>
				<a class="inline-flex min-h-11 items-center rounded-sm bg-white px-5 text-sm font-semibold text-brand-700 hover:bg-brand-50" href={appPath(`/book/${data.slug}#rooms`)}>See rooms</a>
			</div>
			{#if photo}
				<img src={appPath(photoPath(data.slug, photo.id))} alt={photo.alt || data.hotel.property.name} class="h-48 w-full object-cover md:h-full md:max-h-80" />
			{/if}
		</aside>

		<ul class="grid gap-4 border-t border-slate-200 pt-6 text-sm sm:grid-cols-3">
			<li><p class="font-semibold">Your bookings in one place</p><p class="text-slate-600">Everything you book while logged in is listed in your account.</p></li>
			<li><p class="font-semibold">Faster checkout</p><p class="text-slate-600">Your name and email are filled in for you.</p></li>
			<li><p class="font-semibold">Rooms held while you finish</p><p class="text-slate-600">The countdown shows how long your selection is reserved.</p></li>
		</ul>
	{/if}
</main>
