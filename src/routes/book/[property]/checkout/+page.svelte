<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { ask, send } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { BOOKING_PAYMENT_LABEL } from '$lib/shared/domain/enums';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
	import { SearchAvailability, type AvailabilityOffer, type AvailabilityView } from '$lib/features/booking-engine/search-availability/contract';
	import { holdCart } from '$lib/features/booking-engine/hold-rooms/hold-cart';
	import HoldTimer from '$lib/features/booking-engine/ui/HoldTimer.svelte';
	import StaySummary from '$lib/features/booking-engine/ui/StaySummary.svelte';
	import { cartDeposit, cartTotal, clearDraft, isSoldOut, loadDraft, newHoldId, resolveCart, saveDone, saveDraft, stepPath } from '$lib/features/booking-engine/wizard';

	let { data } = $props();
	const hotel = $derived(data.hotel.property);
	// svelte-ignore state_referenced_locally
	let draft = $state(loadDraft(data.slug));
	// Prefilled once and editable: the guest may book for someone else.
	// svelte-ignore state_referenced_locally
	const account = data.account;
	if (account) for (const key of ['firstName', 'lastName', 'email'] as const) draft.guest[key] ||= account[key];
	let view = $state<AvailabilityView | null>(null);
	let kept = $state<AvailabilityOffer[]>([]);
	let error = $state<ApiError | null>(null);
	let pending = $state(true);
	let booked = $state(false);
	/** When the room hold ends, on this browser's clock. */
	let deadline = $state<number | null>(null);
	/** The hold had run out and was taken again (e.g. page reloaded after expiry). */
	let renewed = $state(false);
	/** Browser check only: not stored and not sent. */
	let agreed = $state(false);
	let left = false;

	// After success the draft stays cleared, so Back cannot resubmit it.
	$effect(() => {
		if (!booked) saveDraft(data.slug, draft);
	});

	const guestName = $derived(`${draft.guest.firstName.trim()} ${draft.guest.lastName.trim()}`.trim().slice(0, 120));
	// Not stored: a billing name equal to the guest name restores the tick after refresh or Back.
	// svelte-ignore state_referenced_locally
	let sameName = $state(draft.billing.name !== '' && draft.billing.name === guestName);
	$effect(() => {
		if (sameName) draft.billing.name = guestName;
	});

	onMount(() => {
		void load();
		return () => (left = true);
	});

	function backToHotel(notice: string) {
		draft.notice = notice;
		saveDraft(data.slug, draft);
		return goto(appPath(stepPath(data.slug, 'hotel')), { replaceState: true });
	}

	/** This session was booked before, e.g. the first response got lost. */
	function alreadyBooked(code: string) {
		booked = true;
		clearDraft(data.slug);
		return goto(appPath(`/book/${data.slug}/confirmation?code=${encodeURIComponent(code)}&booked=1`), { replaceState: true });
	}

	/** Hold the rooms, then price them. Also runs on Retry and on Refresh after the hold expired. */
	async function load() {
		const { checkIn, checkOut } = draft;
		if (!checkIn || !checkOut) return; // the load guard already requires both
		pending = true;
		error = null;
		deadline = null;
		draft.holdId ||= newHoldId();
		const hold = await holdCart(data.slug, draft.holdId, checkIn, checkOut, draft.rooms);
		if (left) return;
		if (hold.ok) {
			if (hold.data.bookedCode) {
				await alreadyBooked(hold.data.bookedCode);
				return;
			}
			renewed = hold.data.renewed;
			if (hold.data.expiresInSeconds !== null) deadline = Date.now() + hold.data.expiresInSeconds * 1000;
			await search();
		} else if (hold.error.code === 'CONFLICT') {
			await search(hold.error.message);
		} else {
			error = hold.error;
		}
		if (error) view = null; // shows Retry; the draft keeps the typed fields
		pending = false;
	}

	/** `soldOut`: why the rooms could not be held; the guest then goes back to the hotel page. */
	async function search(soldOut?: string) {
		const { checkIn, checkOut, adults, children } = draft;
		if (!checkIn || !checkOut) return; // the load guard already requires both
		const r = await ask(SearchAvailability, { property: data.slug, checkIn, checkOut, adults, children, holdId: draft.holdId || undefined });
		if (left) return;
		if (!r.ok) {
			error = r.error;
			return;
		}
		const cart = resolveCart(draft.rooms, r.data.offers);
		if (cart.dropped > 0) {
			draft.rooms = cart.kept.map((o) => ({ roomTypeId: o.roomTypeId, ratePlanId: o.ratePlanId }));
			if (soldOut) {
				await holdCart(data.slug, draft.holdId, checkIn, checkOut, draft.rooms);
				if (left) return;
			}
			await backToHotel(`${cart.dropped} room(s) are no longer available for these dates and were removed. Choose other dates or another room with Book now.`);
			return;
		}
		if (soldOut) {
			await backToHotel(soldOut);
			return;
		}
		if (!r.data.property.bankTransferDetails) draft.paymentChoice = 'PAY_AT_HOTEL';
		kept = cart.kept;
		view = r.data;
	}

	async function confirm(e: SubmitEvent & { currentTarget: HTMLFormElement }) {
		e.preventDefault();
		const form = e.currentTarget;
		if (!view || pending || booked) return;
		// `required` accepts blanks, the server does not: trim, then let the browser point at the empty field.
		for (const key of ['firstName', 'lastName', 'email'] as const) draft.guest[key] = draft.guest[key].trim();
		for (const key of ['name', 'address'] as const) draft.billing[key] = draft.billing[key].trim();
		await tick();
		// Check before `pending`: a disabled fieldset is skipped by validation.
		if (!form.checkValidity()) {
			form.reportValidity();
			return;
		}
		pending = true;
		error = null;
		const { guest, billing, notes, paymentChoice } = draft;
		const { checkIn, checkOut, nights, party, property } = view;
		const r = await send(CreateBooking, {
			property: data.slug,
			holdId: draft.holdId || undefined,
			checkIn,
			checkOut,
			rooms: kept.map((o) => ({ roomTypeId: o.roomTypeId, ratePlanId: o.ratePlanId, adults: party.adults, children: party.children })),
			guest,
			notes: notes || undefined,
			billingName: billing.name || undefined,
			billingCompany: billing.company.trim() || undefined,
			billingAddress: billing.address || undefined,
			billingTaxId: billing.taxId.trim() || undefined,
			paymentChoice,
			expectedTotalCents: cartTotal(kept)
		});
		if (r.ok) {
			booked = true;
			saveDone(data.slug, {
				booking: r.data,
				checkIn,
				checkOut,
				nights,
				currency: property.currency,
				rooms: kept.map((o) => ({ name: o.name, planName: o.plan.name })),
				guestName: `${guest.firstName} ${guest.lastName}`,
				paymentChoice,
				bankTransferDetails: paymentChoice === 'BANK_TRANSFER' ? property.bankTransferDetails : null,
				depositCents: paymentChoice === 'BANK_TRANSFER' ? cartDeposit(kept) : null
			});
			clearDraft(data.slug);
			await goto(appPath(stepPath(data.slug, 'done')), { replaceState: true });
		} else if (!left) {
			const details = r.error.details as { expired?: unknown; bookedCode?: unknown } | null | undefined;
			// Signed out meanwhile: the draft and the hold stay for the return to checkout.
			if (r.error.code === 'UNAUTHENTICATED') await goto(appPath(`/book/${data.slug}/account?next=checkout`), { invalidateAll: true, replaceState: true });
			else if (typeof details?.bookedCode === 'string') await alreadyBooked(details.bookedCode);
			else if (details?.expired) deadline = Date.now();
			else if (isSoldOut(r.error)) await backToHotel(r.error.message);
			else {
				error = r.error.code === 'NETWORK' ? { ...r.error, message: 'We could not confirm whether your booking went through. Press Confirm booking again — you will not be booked twice.' } : r.error;
				// Stale total or bank transfer withdrawn: reload so the guest sees it before confirming again.
				if (r.error.code === 'CONFLICT' || r.error.code === 'VALIDATION') await search();
			}
		}
		pending = false;
	}
</script>

<svelte:head><title>Checkout · {hotel.name}</title></svelte:head>

<main class="mx-auto max-w-5xl p-4 sm:p-8">
	<h1 class="mb-1 text-2xl font-semibold">Checkout</h1>
	<div class="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 text-sm">
		<a class="text-brand-700 hover:underline" href={appPath(stepPath(data.slug, 'hotel'))}>Change rooms or dates</a>
		<HoldTimer deadline={pending ? null : deadline} onrefresh={load} />
	</div>

	{#if renewed}<p role="status" class="mb-4 border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900">Your session had expired. Your rooms are held again.</p>{/if}

	{#if view}
		<div class="grid gap-4 lg:grid-cols-[1fr_320px]">
			<div class="min-w-0 lg:order-last">
				<StaySummary hotelName={hotel.name} offers={kept} checkIn={view.checkIn} checkOut={view.checkOut} party={view.party} currency={view.property.currency} taxNotes={view.property.taxNotes} />
			</div>
			<form onsubmit={confirm} class="min-w-0">
				<fieldset class="min-w-0 space-y-4" disabled={pending || booked}>
					{#if hotel.checkInTime || hotel.checkOutTime || hotel.importantInfo}
						<section class="card space-y-1 p-4 text-sm">
							<h2 class="mb-2 font-semibold">Important info</h2>
							{#if hotel.checkInTime}<p>Check-in: {hotel.checkInTime}</p>{/if}
							{#if hotel.checkOutTime}<p>Check-out: {hotel.checkOutTime}</p>{/if}
							{#if hotel.importantInfo}<p class="break-words whitespace-pre-line">{hotel.importantInfo}</p>{/if}
						</section>
					{/if}
					<section class="card grid gap-3 p-4 sm:grid-cols-2">
						<h2 class="font-semibold sm:col-span-2">Guest</h2>
						<div><label class="label" for="g-fn">First name</label><input id="g-fn" class="input" bind:value={draft.guest.firstName} required maxlength="60" autocomplete="given-name" /></div>
						<div><label class="label" for="g-ln">Last name</label><input id="g-ln" class="input" bind:value={draft.guest.lastName} required maxlength="60" autocomplete="family-name" /></div>
					</section>
					<section class="card grid gap-3 p-4 sm:grid-cols-2">
						<h2 class="font-semibold sm:col-span-2">Contact</h2>
						<div><label class="label" for="g-em">Email</label><input id="g-em" class="input" type="email" pattern="[^@\s]+@[^@\s]+\.[^@\s]+" title="Enter an address like name@example.com" bind:value={draft.guest.email} required maxlength="254" autocomplete="email" /></div>
						<div><label class="label" for="g-ph">Phone (optional)</label><input id="g-ph" class="input" pattern="[0-9+\(\)\-.\s]*" title="Digits, spaces and + ( ) - . only" bind:value={draft.guest.phone} maxlength="40" autocomplete="tel" /></div>
					</section>
					<section class="card grid gap-3 p-4 sm:grid-cols-2">
						<h2 class="font-semibold sm:col-span-2">Billing</h2>
						<label class="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" bind:checked={sameName} /> Billing name is the same as guest name</label>
						<div><label class="label" for="b-na">Billing name</label><input id="b-na" class="input" bind:value={draft.billing.name} readonly={sameName} required maxlength="120" autocomplete="billing name" /></div>
						<div><label class="label" for="b-co">Company (optional)</label><input id="b-co" class="input" bind:value={draft.billing.company} maxlength="160" autocomplete="billing organization" /></div>
						<div class="sm:col-span-2"><label class="label" for="b-ad">Billing address</label><textarea id="b-ad" class="input" rows="3" bind:value={draft.billing.address} required maxlength="400" autocomplete="billing street-address"></textarea></div>
						<div><label class="label" for="b-tx">Tax ID (optional)</label><input id="b-tx" class="input" bind:value={draft.billing.taxId} maxlength="40" /></div>
					</section>
					<section class="card p-4">
						<h2 class="mb-3 font-semibold"><label for="g-no">Special requests (optional)</label></h2>
						<textarea id="g-no" class="input" rows="2" bind:value={draft.notes} maxlength="500"></textarea>
					</section>
					<section class="card p-4">
						<fieldset class="min-w-0 space-y-3 text-sm">
							<legend class="mb-3 text-base font-semibold">Payment</legend>
							<label class="flex items-center gap-2"><input type="radio" name="payment" value="PAY_AT_HOTEL" bind:group={draft.paymentChoice} /> {BOOKING_PAYMENT_LABEL.PAY_AT_HOTEL}</label>
							{#if view.property.bankTransferDetails}
								<label class="flex items-center gap-2"><input type="radio" name="payment" value="BANK_TRANSFER" bind:group={draft.paymentChoice} /> {BOOKING_PAYMENT_LABEL.BANK_TRANSFER}</label>
								{#if draft.paymentChoice === 'BANK_TRANSFER'}
									<div class="space-y-2 rounded-md bg-slate-50 p-3">
										<p class="font-semibold">Deposit now: {formatMoney(cartDeposit(kept), view.property.currency)} (first night{kept.length > 1 ? ' of each room' : ''}, incl. taxes)</p>
										<p>Balance at the hotel: {formatMoney(cartTotal(kept) - cartDeposit(kept), view.property.currency)}</p>
										<p class="break-words whitespace-pre-line">{view.property.bankTransferDetails}</p>
										<p class="text-xs text-slate-500">Use your booking code as the payment reference. It is shown after you confirm.</p>
									</div>
								{/if}
							{/if}
						</fieldset>
					</section>
					{#if hotel.bookingTerms}
						<section class="card space-y-3 p-4 text-sm">
							<details>
								<summary class="cursor-pointer font-semibold">Booking terms</summary>
								<p class="mt-2 break-words whitespace-pre-line">{hotel.bookingTerms}</p>
							</details>
							<label class="flex items-center gap-2"><input type="checkbox" bind:checked={agreed} required /> I agree to the booking terms</label>
						</section>
					{/if}
					<ErrorNote {error} />
					<div class="flex flex-wrap items-center justify-between gap-3">
						<p class="font-semibold">Total, incl. taxes: {formatMoney(cartTotal(kept), view.property.currency)}</p>
						<button class="btn-primary w-full sm:w-auto">Confirm booking</button>
					</div>
				</fieldset>
			</form>
		</div>
	{:else if pending}
		<p role="status" class="text-sm text-slate-500">Checking availability…</p>
	{:else}
		<ErrorNote {error} />
		<button type="button" class="btn-primary mt-3" onclick={load}>Retry</button>
	{/if}
</main>
