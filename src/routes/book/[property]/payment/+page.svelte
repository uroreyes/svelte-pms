<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { ask, send } from '$lib/shared/cqrs/client';
	import type { ApiError } from '$lib/shared/cqrs/contract';
	import { BOOKING_PAYMENT_LABEL } from '$lib/shared/domain/enums';
	import { appPath } from '$lib/shared/paths';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
	import { SearchAvailability, type AvailabilityOffer, type AvailabilityView } from '$lib/features/booking-engine/search-availability/contract';
	import StaySummary from '$lib/features/booking-engine/ui/StaySummary.svelte';
	import { cartTotal, clearDraft, isSoldOut, loadDraft, resolveCart, saveDone, saveDraft, stepPath } from '$lib/features/booking-engine/wizard';

	let { data } = $props();
	// svelte-ignore state_referenced_locally
	let draft = $state(loadDraft(data.slug));
	let view = $state<AvailabilityView | null>(null);
	let kept = $state<AvailabilityOffer[]>([]);
	let error = $state<ApiError | null>(null);
	let pending = $state(true);
	let booked = $state(false);
	let left = false;

	// After success the draft stays cleared, so Back cannot resubmit it.
	$effect(() => {
		if (!booked) saveDraft(data.slug, draft);
	});

	onMount(() => {
		void search().then(() => (pending = false));
		return () => (left = true);
	});

	function backToRooms(notice: string) {
		draft.notice = notice;
		saveDraft(data.slug, draft);
		return goto(appPath(stepPath(data.slug, 'rooms')), { replaceState: true });
	}

	async function search() {
		const { checkIn, checkOut, adults, children } = draft;
		if (!checkIn || !checkOut) return; // the load guard already requires both
		const r = await ask(SearchAvailability, { property: data.slug, checkIn, checkOut, adults, children });
		if (left) return;
		if (!r.ok) {
			error = r.error;
			return;
		}
		const cart = resolveCart(draft.rooms, r.data.offers);
		if (cart.dropped > 0) {
			await backToRooms(`${cart.dropped} room(s) are no longer available for these dates and were removed.`);
			return;
		}
		if (!r.data.property.bankTransferDetails) draft.paymentChoice = 'PAY_AT_HOTEL';
		kept = cart.kept;
		view = r.data;
	}

	async function confirm(e: SubmitEvent) {
		e.preventDefault();
		if (!view || pending || booked) return;
		pending = true;
		error = null;
		const { guest, billing, notes, paymentChoice } = draft;
		const { checkIn, checkOut, nights, party, property } = view;
		// shortcut: no idempotency key, a lost response then retry can double-book; add a client request id with real payment (PR-12).
		const r = await send(CreateBooking, {
			property: data.slug,
			checkIn,
			checkOut,
			rooms: kept.map((o) => ({ roomTypeId: o.roomTypeId, ratePlanId: o.ratePlanId, adults: party.adults, children: party.children })),
			guest,
			notes: notes || undefined,
			billingName: billing.name.trim() || undefined,
			billingCompany: billing.company.trim() || undefined,
			billingAddress: billing.address.trim() || undefined,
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
				bankTransferDetails: paymentChoice === 'BANK_TRANSFER' ? property.bankTransferDetails : null
			});
			clearDraft(data.slug);
			await goto(appPath(stepPath(data.slug, 'done')), { replaceState: true });
		} else if (!left) {
			if (isSoldOut(r.error)) await backToRooms(r.error.message);
			else {
				error = r.error.code === 'NETWORK' ? { ...r.error, message: 'We could not confirm whether your booking went through. Contact the property before trying again.' } : r.error;
				// Stale total or bank transfer withdrawn: reload so the guest sees it before confirming again.
				if (r.error.code === 'CONFLICT' || r.error.code === 'VALIDATION') await search();
			}
		}
		pending = false;
	}
</script>

<svelte:head><title>Payment{view ? ` · ${view.property.name}` : ''}</title></svelte:head>

<main class="mx-auto max-w-5xl p-4 sm:p-8">
	<h1 class="mb-1 text-2xl font-semibold">Payment</h1>
	<p class="mb-6 text-sm"><a class="text-brand-700 hover:underline" href={appPath(stepPath(data.slug, 'billing'))}>Back to billing details</a></p>

	<div class="mb-4"><ErrorNote {error} /></div>

	{#if view}
		<div class="grid gap-4 lg:grid-cols-[1fr_300px]">
			<form onsubmit={confirm} class="card h-fit space-y-4 p-4">
				<fieldset class="space-y-3 text-sm" disabled={pending || booked}>
					<legend class="mb-2 font-semibold">Payment</legend>
					<label class="flex items-center gap-2"><input type="radio" name="payment" value="PAY_AT_HOTEL" bind:group={draft.paymentChoice} /> {BOOKING_PAYMENT_LABEL.PAY_AT_HOTEL}</label>
					{#if view.property.bankTransferDetails}
						<label class="flex items-center gap-2"><input type="radio" name="payment" value="BANK_TRANSFER" bind:group={draft.paymentChoice} /> {BOOKING_PAYMENT_LABEL.BANK_TRANSFER}</label>
						{#if draft.paymentChoice === 'BANK_TRANSFER'}
							<div class="space-y-2 rounded-md bg-slate-50 p-3">
								<p class="whitespace-pre-line break-words">{view.property.bankTransferDetails}</p>
								<p class="text-xs text-slate-500">Use your booking code as the payment reference. It is shown after you confirm.</p>
							</div>
						{/if}
					{/if}
				</fieldset>
				<button class="btn-primary w-full sm:w-auto" disabled={pending || booked}>Confirm booking</button>
			</form>
			<StaySummary offers={kept} checkIn={view.checkIn} checkOut={view.checkOut} party={view.party} currency={view.property.currency} />
		</div>
	{:else if pending}
		<p role="status" class="text-sm text-slate-500">Checking availability…</p>
	{:else if error}
		<a class="text-sm text-brand-700 hover:underline" href={appPath(stepPath(data.slug, 'dates'))}>Change dates</a>
	{/if}
</main>
