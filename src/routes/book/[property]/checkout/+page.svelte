<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { ask, send } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { BOOKING_PAYMENT_LABEL, TRANSFER_CHANNEL_LABEL } from '$lib/shared/domain/enums';
	import { formatMoney } from '$lib/shared/domain/money';
	import { appPath } from '$lib/shared/paths';
	import { photoPath } from '$lib/shared/domain/photo';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
	import { SearchAvailability, type AvailabilityOffer, type AvailabilityView } from '$lib/features/booking-engine/search-availability/contract';
	import { createBookingSession, RENEWED_MESSAGE } from '$lib/features/booking-engine/session.svelte';
	import BookingSteps from '$lib/features/booking-engine/ui/BookingSteps.svelte';
	import PageBand from '$lib/features/booking-engine/ui/PageBand.svelte';
	import HoldTimer from '$lib/features/booking-engine/ui/HoldTimer.svelte';
	import RemoveRoomDialog from '$lib/features/booking-engine/ui/RemoveRoomDialog.svelte';
	import StaySummary from '$lib/features/booking-engine/ui/StaySummary.svelte';
	import TransferInstructions from '$lib/features/booking-engine/ui/TransferInstructions.svelte';
	import { cartDeposit, cartTotal, isSoldOut, loadDraft, resolveCart, saveDone, saveDraft, stepPath } from '$lib/features/booking-engine/wizard';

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
	// svelte-ignore state_referenced_locally
	const session = createBookingSession(data.slug);
	/** Room the guest is asked to confirm removing: its place in `kept`. */
	let removeAt = $state<number | null>(null);
	let removing = $state(false);
	let removeError = $state<ApiError | null>(null);
	let removedMessage = $state('');
	/** Browser check only: not stored and not sent. */
	let agreed = $state(false);

	const transfer = $derived(view?.property.transfer ?? null);
	/** The chosen channel's instructions; null when paying at the hotel. */
	const transferOption = $derived(
		draft.paymentChoice === 'BANK_TRANSFER' ? (transfer?.options.find((o) => o.channel === draft.transferChannel) ?? null) : null
	);

	const bandPhoto = $derived(data.hotel.photos[0] ? appPath(photoPath(data.slug, data.hotel.photos[0].id)) : null);
	/** First room's photo, for the summary. */
	const image = $derived.by(() => {
		const type = data.hotel.roomTypes.find((t) => t.id === kept[0]?.roomTypeId);
		const photo = type?.photos[0];
		return type && photo ? { src: appPath(photoPath(data.slug, photo.id)), alt: photo.alt || type.name } : null;
	});

	$effect(() => {
		if (!session.booked) saveDraft(data.slug, draft);
	});

	const guestName = $derived(`${draft.guest.firstName.trim()} ${draft.guest.lastName.trim()}`.trim().slice(0, 120));
	// Not stored: a billing name equal to the guest name restores the tick after refresh or Back.
	// svelte-ignore state_referenced_locally
	let sameName = $state(draft.billing.name === '' || draft.billing.name === guestName);
	$effect(() => {
		if (sameName) draft.billing.name = guestName;
	});

	onMount(() => {
		void load();
		return session.leave;
	});

	function backToRooms(notice: string) {
		draft.notice = notice;
		saveDraft(data.slug, draft);
		return goto(appPath(stepPath(data.slug, 'rooms')), { replaceState: true });
	}

	/** Hold the rooms, then price them. Also runs on Retry and on Refresh after the hold expired. */
	async function load() {
		if (!draft.checkIn || !draft.checkOut) return; // the load guard already requires both
		pending = true;
		error = null;
		removeAt = null;
		removedMessage = '';
		session.stop();
		const hold = await session.hold(draft);
		if (!hold) return;
		if (hold.ok) await search();
		else if (hold.error.code === 'CONFLICT') await search(hold.error.message);
		else error = hold.error;
		if (error) view = null; // shows Retry; the draft keeps the typed fields
		pending = false;
	}

	/** `soldOut`: why the rooms could not be held; the guest then goes back to the hotel page. */
	async function search(soldOut?: string) {
		const { checkIn, checkOut, adults, children } = draft;
		if (!checkIn || !checkOut) return; // the load guard already requires both
		const r = await ask(SearchAvailability, { property: data.slug, checkIn, checkOut, adults, children, holdId: draft.holdId || undefined });
		if (session.left) return;
		if (!r.ok) {
			error = r.error;
			return;
		}
		const cart = resolveCart(draft.rooms, r.data.offers);
		if (cart.dropped > 0) {
			draft.rooms = cart.kept.map((o) => ({ roomTypeId: o.roomTypeId, ratePlanId: o.ratePlanId }));
			if (soldOut) {
				if (!(await session.hold(draft))) return;
			}
			await backToRooms(`${cart.dropped} room(s) do not fit these dates or guest numbers and were removed. Choose other dates or another room.`);
			return;
		}
		if (soldOut) {
			await backToRooms(soldOut);
			return;
		}
		const options = r.data.property.transfer?.options ?? [];
		if (!options.some((o) => o.channel === draft.transferChannel)) draft.transferChannel = options[0]?.channel ?? null;
		if (!r.data.property.transfer) draft.paymentChoice = 'PAY_AT_HOTEL';
		kept = cart.kept;
		view = r.data;
	}

	function askRemove(index: number) {
		removeError = null;
		removeAt = index;
	}

	/** Release the room first, then take it off the page: a failure leaves the booking as it was. */
	async function removeRoom() {
		const index = removeAt;
		const offer = index === null ? undefined : kept[index];
		if (!offer || removing || pending || session.booked) return;
		removing = true;
		removeError = null;
		try {
			const next = kept.filter((_, i) => i !== index);
			const rooms = next.map((o) => ({ roomTypeId: o.roomTypeId, ratePlanId: o.ratePlanId }));
			const hold = await session.hold(draft, rooms);
			if (!hold) return;
			if (!hold.ok && hold.error.code !== 'CONFLICT') {
				removeError = hold.error;
				return;
			}
			draft.rooms = rooms;
			// The hold had run out and another room is gone too: check the whole booking again.
			if (!hold.ok) return await load();
			if (!next.length) return await backToRooms(`${offer.name} was removed. Choose a room to continue.`);
			kept = next;
			removeAt = null;
			removedMessage = `${offer.name} was removed from your booking.`;
			await tick();
			// The button that had the focus is gone.
			document.getElementById('stay-message')?.focus({ preventScroll: true });
		} finally {
			removing = false;
		}
	}

	async function confirm(e: SubmitEvent & { currentTarget: HTMLFormElement }) {
		e.preventDefault();
		const form = e.currentTarget;
		if (!view || pending || removing || session.booked) return;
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
		const paidBy = property.transfer && transferOption ? { ...transferOption, email: property.transfer.email } : null;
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
			transferChannel: paymentChoice === 'BANK_TRANSFER' ? (draft.transferChannel ?? undefined) : undefined,
			expectedTotalCents: cartTotal(kept)
		});
		if (r.ok) {
			session.complete();
			saveDone(data.slug, {
				booking: r.data,
				checkIn,
				checkOut,
				nights,
				currency: property.currency,
				rooms: kept.map((o) => ({ name: o.name, planName: o.plan.name, nights: o.quote.nights })),
				guestName: `${guest.firstName} ${guest.lastName}`,
				paymentChoice,
				transfer: paidBy,
				depositCents: paymentChoice === 'BANK_TRANSFER' ? cartDeposit(kept) : null
			});
			await goto(appPath(stepPath(data.slug, 'done')), { replaceState: true });
		} else if (!session.left) {
			const details = r.error.details as { expired?: unknown; bookedCode?: unknown } | null | undefined;
			// Signed out meanwhile: the draft and the hold stay for the return to checkout.
			if (r.error.code === 'UNAUTHENTICATED') await goto(appPath(`/book/${data.slug}/account?next=checkout`), { invalidateAll: true, replaceState: true });
			else if (typeof details?.bookedCode === 'string') await session.alreadyBooked(details.bookedCode);
			else if (details?.expired) session.expire();
			else if (isSoldOut(r.error)) await backToRooms(r.error.message);
			else {
				error = r.error.code === 'NETWORK' ? { ...r.error, message: `We could not confirm whether your booking went through. Press ${paymentChoice === 'BANK_TRANSFER' ? 'Place booking' : 'Confirm booking'} again — you will not be booked twice.` } : r.error;
				// Stale total or transfer option withdrawn: reload so the guest sees it before confirming again.
				if (r.error.code === 'CONFLICT' || r.error.code === 'VALIDATION') await search();
			}
		}
		pending = false;
	}
</script>

<svelte:head><title>Checkout · {hotel.name}</title></svelte:head>

<main class="flex-1 bg-slate-50">
	<PageBand title="Complete your booking" image={bandPhoto} back={{ href: appPath(stepPath(data.slug, 'rooms')), label: 'Change rooms or dates' }}>
		<div class="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
			<BookingSteps current={1} />
			<div class="[&>p]:rounded-full [&>p]:bg-(--sand) [&>p]:px-4 [&>p]:py-2 [&>p]:font-semibold [&>p]:tabular-nums [&>p]:text-brand-700">
				<HoldTimer deadline={pending ? null : session.deadline} onrefresh={load} />
			</div>
		</div>
	</PageBand>
	<div class="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
		{#if session.renewed}<p role="status" class="mb-4 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">{RENEWED_MESSAGE}</p>{/if}

		{#if view}
			<div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-8">
				<div class="min-w-0 lg:sticky lg:top-6 lg:order-last">
					<StaySummary
						hotelName={hotel.name}
						offers={kept}
						checkIn={view.checkIn}
						checkOut={view.checkOut}
						party={view.party}
						currency={view.property.currency}
						taxNotes={view.property.taxNotes}
						{image}
						checkInTime={hotel.checkInTime}
						checkOutTime={hotel.checkOutTime}
						importantInfo={hotel.importantInfo}
						message={removedMessage}
						disabled={pending || removing || session.booked}
						onremove={askRemove}
					/>
				</div>
				<form onsubmit={confirm} class="min-w-0">
					<fieldset class="min-w-0 space-y-4" disabled={pending || session.booked}>
						<section class="card grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
							<h2 class="text-2xl sm:col-span-2">Who’s staying</h2>
							<div><label class="label" for="g-fn">First name</label><input id="g-fn" class="input min-h-11 text-base" bind:value={draft.guest.firstName} required maxlength="60" autocomplete="given-name" /></div>
							<div><label class="label" for="g-ln">Last name</label><input id="g-ln" class="input min-h-11 text-base" bind:value={draft.guest.lastName} required maxlength="60" autocomplete="family-name" /></div>
							<div><label class="label" for="g-em">Email</label><input id="g-em" class="input min-h-11 text-base" type="email" pattern="[^@\s]+@[^@\s]+\.[^@\s]+" title="Enter an address like name@example.com" bind:value={draft.guest.email} required maxlength="254" autocomplete="email" /></div>
							<div><label class="label" for="g-ph">Phone (optional)</label><input id="g-ph" class="input min-h-11 text-base" type="tel" pattern="[0-9+\(\)\-.\s]*" title="Digits, spaces and + ( ) - . only" bind:value={draft.guest.phone} maxlength="40" autocomplete="tel" /></div>
							<div class="sm:col-span-2"><label class="label" for="g-no">Special requests (optional)</label><textarea id="g-no" class="input text-base" rows="2" bind:value={draft.notes} maxlength="500"></textarea></div>
						</section>

						<section class="card space-y-4 p-5 sm:p-6">
							<h2 class="text-2xl">Billing</h2>
							<div><label class="label" for="b-ad">Billing address</label><textarea id="b-ad" class="input text-base" rows="2" bind:value={draft.billing.address} required maxlength="400" autocomplete="billing street-address"></textarea></div>
							<label class="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" class="h-5 w-5 accent-brand-600" bind:checked={sameName} /> Bill to the guest named above</label>
							{#if !sameName}
								<div><label class="label" for="b-na">Billing name</label><input id="b-na" class="input min-h-11 text-base" bind:value={draft.billing.name} required maxlength="120" autocomplete="billing name" /></div>
							{/if}
							<details open={draft.billing.company !== '' || draft.billing.taxId !== ''}>
								<summary class="cursor-pointer py-3 text-sm text-brand-700">Add a company or tax ID</summary>
								<div class="grid gap-4 pt-1 sm:grid-cols-2">
									<div><label class="label" for="b-co">Company</label><input id="b-co" class="input min-h-11 text-base" bind:value={draft.billing.company} maxlength="160" autocomplete="billing organization" /></div>
									<div><label class="label" for="b-tx">Tax ID</label><input id="b-tx" class="input min-h-11 text-base" bind:value={draft.billing.taxId} maxlength="40" /></div>
								</div>
							</details>
						</section>

						<section class="card p-5 sm:p-6">
							<fieldset class="min-w-0 space-y-3 text-sm">
								<legend class="mb-3 text-xl">Payment</legend>
								<label class="flex cursor-pointer items-start gap-3 rounded border border-slate-300 p-4 has-checked:border-brand-600 has-checked:bg-brand-50">
									<input type="radio" class="mt-0.5 h-5 w-5 accent-brand-600" name="payment" value="PAY_AT_HOTEL" bind:group={draft.paymentChoice} />
									<span><span class="block text-base font-semibold">{BOOKING_PAYMENT_LABEL.PAY_AT_HOTEL}</span><span class="text-slate-600">Nothing to pay now.</span></span>
								</label>
								{#if transfer}
									<label class="flex cursor-pointer items-start gap-3 rounded border border-slate-300 p-4 has-checked:border-brand-600 has-checked:bg-brand-50">
										<input type="radio" class="mt-0.5 h-5 w-5 accent-brand-600" name="payment" value="BANK_TRANSFER" bind:group={draft.paymentChoice} />
										<span><span class="block text-base font-semibold">{BOOKING_PAYMENT_LABEL.BANK_TRANSFER}</span><span class="text-slate-600">Deposit of {formatMoney(cartDeposit(kept), view.property.currency)} by transfer, the rest at the hotel. Confirmed once front desk checks your payment.</span></span>
									</label>
									{#if transferOption}
										<div class="space-y-3 rounded bg-slate-50 p-4">
											<div class="flex flex-wrap gap-x-6" role="radiogroup" aria-label="Transfer method">
												{#each transfer.options as option (option.channel)}
													<label class="flex min-h-11 cursor-pointer items-center gap-2">
														<input type="radio" class="h-5 w-5 accent-brand-600" name="channel" value={option.channel} bind:group={draft.transferChannel} />
														{TRANSFER_CHANNEL_LABEL[option.channel]}
													</label>
												{/each}
											</div>
											<TransferInstructions
												slug={data.slug}
												channel={transferOption.channel}
												email={transfer.email}
												qrId={transferOption.qrId}
												details={transferOption.details}
												depositCents={cartDeposit(kept)}
												currency={view.property.currency}
												bookingCode={null}
											/>
											<p>Balance at the hotel: {formatMoney(cartTotal(kept) - cartDeposit(kept), view.property.currency)}</p>
										</div>
									{/if}
								{/if}
							</fieldset>
						</section>

						<section class="card space-y-3 p-5 text-sm sm:p-6">
							{#if hotel.bookingTerms}
								<details>
									<summary class="cursor-pointer py-3 text-brand-700">Read the booking terms</summary>
									<p class="mt-1 break-words whitespace-pre-line">{hotel.bookingTerms}</p>
								</details>
								<label class="flex min-h-11 items-center gap-3"><input type="checkbox" class="h-5 w-5 accent-brand-600" bind:checked={agreed} required /> I agree to the booking terms</label>
							{/if}
							<ErrorNote {error} />
							<button class="btn-primary min-h-12 w-full text-base">{pending ? 'Please wait…' : `${transferOption ? 'Place booking' : 'Confirm booking'} · ${formatMoney(cartTotal(kept), view.property.currency)}`}</button>
						</section>
					</fieldset>
				</form>
			</div>
		{:else if pending}
			<p role="status" class="text-sm text-slate-500">Checking availability…</p>
		{:else}
			<ErrorNote {error} />
			<button type="button" class="btn-primary mt-3" onclick={load}>Retry</button>
		{/if}
	</div>
</main>

{#if removeAt !== null && kept[removeAt]}
	<RemoveRoomDialog offer={kept[removeAt]!} last={kept.length === 1} busy={removing} error={removeError} onremove={removeRoom} onclose={() => (removeAt = null)} />
{/if}
