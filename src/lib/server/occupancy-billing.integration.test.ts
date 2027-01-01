/**
 * Correcting the bill of in-house guests: when a change re-prices nights already charged,
 * the night is voided and posted again in the same transaction. Settled folios are never changed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DB } from './db/client';
import { folio, folioItem, property, ratePlan, ratePlanDaily, reservation, reservationNight, roomType } from './db/schema';
import { executeCommand, executeQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { reversedItemIds } from '$lib/shared/domain/folio';
import { CreateReservation } from '$lib/features/reservations/create-reservation/contract';
import { createFrontDeskReservation } from '$lib/features/reservations/create-reservation/handler.server';
import { ModifyReservation } from '$lib/features/reservations/modify-reservation/contract';
import { modifyReservation } from '$lib/features/reservations/modify-reservation/handler.server';
import { GetReservation } from '$lib/features/reservations/get-reservation/contract';
import { getReservation } from '$lib/features/reservations/get-reservation/handler.server';
import { MoveRoom } from '$lib/features/reservations/move-room/contract';
import { moveRoom } from '$lib/features/reservations/move-room/handler.server';
import { CheckIn } from '$lib/features/front-desk/check-in/contract';
import { makeCheckIn } from '$lib/features/front-desk/check-in/handler.server';
import { RunNightAudit } from '$lib/features/folio/run-night-audit/contract';
import { runNightAudit } from '$lib/features/folio/run-night-audit/handler.server';
import { PostRoomCharges } from '$lib/features/folio/post-room-charges/contract';
import { postRoomCharges } from '$lib/features/folio/post-room-charges/handler.server';
import { PostCharge } from '$lib/features/folio/post-charge/contract';
import { postCharge } from '$lib/features/folio/post-charge/handler.server';
import { VoidItem } from '$lib/features/folio/void-item/contract';
import { voidItem } from '$lib/features/folio/void-item/handler.server';
import { OpenSplitFolio } from '$lib/features/folio/open-split-folio/contract';
import { openSplitFolio } from '$lib/features/folio/open-split-folio/handler.server';
import { TransferItem } from '$lib/features/folio/transfer-item/contract';
import { transferItem } from '$lib/features/folio/transfer-item/handler.server';
import { GetFolioLedger } from '$lib/features/folio/get-folio-ledger/contract';
import { getFolioLedger } from '$lib/features/folio/get-folio-ledger/handler.server';
import { UpsertRatePlan } from '$lib/features/setup/upsert-rate-plan/contract';
import { upsertRatePlan } from '$lib/features/setup/upsert-rate-plan/handler.server';
import { UpsertTaxRule } from '$lib/features/setup/upsert-tax-rule/contract';
import { upsertTaxRule } from '$lib/features/setup/upsert-tax-rule/handler.server';
import { guest, makeProperty, NOW, openTestDb, TEST_DB_URL, TEST_PII_KEYRING, TODAY, type Fixture } from './testkit';

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const checkIn = makeCheckIn(() => TEST_PII_KEYRING);
const D1 = TODAY;
const D2 = '2030-03-02';
const D3 = '2030-03-03';
const OUT = '2030-03-04';
const ctx = (f: Fixture) => ({ db, actor: f.admin, now: NOW });

interface Stay extends Fixture {
	typeId: string;
	reservationId: string;
	folioId: string;
}

interface Options {
	mode?: 'UPFRONT' | 'NIGHTLY';
	adults?: number;
	extraAdultCents?: number;
	types?: Parameters<typeof makeProperty>[1];
	/** 'none': booked on a room type without rate plans. */
	booked?: 'plan' | 'none';
	/** Runs before the booking is made. */
	configure?: (f: Fixture) => Promise<unknown>;
	/** Runs after booking, before check-in. */
	beforeCheckIn?: (reservationId: string) => Promise<unknown>;
}

/** Three-night in-house stay: 100.00 a night, 10% tax, sleeps 6, 4 included, +25.00 per adult. */
async function inHouse(o: Options = {}): Promise<Stay> {
	const f = await makeProperty(db, o.types ?? [['Std', 10000, 2]], { mode: o.mode ?? 'UPFRONT' });
	const typeId = f.types[0]!.id;
	await db.update(roomType).set({ maxOccupancy: 6, baseOccupancy: 4 }).where(eq(roomType.id, typeId));
	if (o.booked !== 'none') {
		await executeCommand(
			UpsertRatePlan,
			upsertRatePlan,
			{ roomTypeId: typeId, name: 'Flexible', code: 'FLEX', includedOccupancy: 4, extraAdultCents: o.extraAdultCents ?? 2500, extraChildCents: 1000, isDefault: true },
			ctx(f)
		);
	}
	await o.configure?.(f);
	const r = await executeCommand(CreateReservation, createFrontDeskReservation, { roomTypeId: typeId, checkIn: D1, checkOut: OUT, adults: o.adults ?? 4, guest }, ctx(f));
	await o.beforeCheckIn?.(r.reservationId);
	const { folioId } = await executeCommand(
		CheckIn,
		checkIn,
		{ reservationId: r.reservationId, roomUnitId: f.types[0]!.units[0]!.id, idDocumentType: 'ID', idDocumentNumber: '1234' },
		ctx(f)
	);
	return { ...f, typeId, reservationId: r.reservationId, folioId };
}

const modify = (f: Stay, change: Record<string, unknown>) =>
	executeCommand(ModifyReservation, modifyReservation, { reservationId: f.reservationId, ...change }, ctx(f));

async function items(f: Stay) {
	const folios = await db.select().from(folio).where(eq(folio.reservationId, f.reservationId));
	return db
		.select()
		.from(folioItem)
		.where(inArray(folioItem.folioId, folios.map((x) => x.id)))
		.orderBy(asc(folioItem.serviceDate), asc(folioItem.postedAt));
}

async function liveRoom(f: Stay) {
	const all = await items(f);
	const reversed = reversedItemIds(all);
	return all.filter((i) => i.type === 'ROOM' && !i.reversesItemId && !reversed.has(i.id));
}

const quoted = async (f: Stay) => (await db.select().from(reservation).where(eq(reservation.id, f.reservationId)))[0]!.quotedTotalCents;
const nights = (f: Stay) => db.select().from(reservationNight).where(eq(reservationNight.reservationId, f.reservationId)).orderBy(asc(reservationNight.date));
const folioRow = async (id: string) => (await db.select().from(folio).where(eq(folio.id, id)))[0]!;
const amounts = async (f: Stay) => (await liveRoom(f)).map((i) => [i.serviceDate, i.unitPriceCents, i.totalCents]);

/** Every folio's projected totals equal its ledger sum. */
async function expectFoliosBalanced(f: Stay) {
	const all = await items(f);
	for (const fo of await db.select().from(folio).where(eq(folio.reservationId, f.reservationId))) {
		const sum = all.filter((i) => i.folioId === fo.id).reduce((s, i) => s + i.totalCents, 0);
		expect([fo.totalChargesCents, fo.balanceCents]).toEqual([sum, sum - fo.totalPaymentsCents]);
	}
}

const split = async (f: Stay) =>
	(await executeCommand(OpenSplitFolio, openSplitFolio, { reservationId: f.reservationId, label: 'Company', payerName: 'Acme', routeRoomCharges: false }, ctx(f))).folioId;

const transfer = (f: Stay, itemId: string, targetFolioId: string) =>
	executeCommand(TransferItem, transferItem, { itemId, targetFolioId, reason: 'Company pays' }, ctx(f));

describe.skipIf(!TEST_DB_URL)('correcting the bill of in-house guests (integration)', () => {
	it('4 → 5 adults voids and re-posts all three charged nights; back to 4 restores the original bill', async () => {
		const f = await inHouse();
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(33000);

		await expect(modify(f, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 41250 });
		let all = await items(f);
		expect(all).toHaveLength(9);
		const voids = all.filter((i) => i.reversesItemId);
		expect(voids.map((i) => [i.totalCents, i.voidReason])).toEqual(Array(3).fill([-11000, 'Guests or rate changed']));
		expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 12500, 13750]));
		expect((await liveRoom(f))[0]!.description).toBe(`Room 101 · Night of ${D1} · base rate 100.00 + 1 additional adult × 25.00`);
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(41250);
		expect(await quoted(f)).toBe(41250);
		await expectFoliosBalanced(f);
		const ledger = await executeQuery(GetFolioLedger, getFolioLedger, { reservationId: f.reservationId }, ctx(f));
		expect(ledger.folios[0]!.taxSummary).toEqual([{ name: 'Tax', amountCents: 3750 }]);

		await expect(modify(f, { adults: 4 })).resolves.toMatchObject({ quotedTotalCents: 33000 });
		all = await items(f);
		expect(all).toHaveLength(15);
		expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 10000, 11000]));
		expect((await liveRoom(f))[0]!.description).toBe(`Room 101 · Night of ${D1}`);
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(33000);
		await expectFoliosBalanced(f);
	});

	it('nightly posting: only the charged night is corrected and the audit posts the rest at the new price', async () => {
		const f = await inHouse({ mode: 'NIGHTLY' });
		await executeCommand(RunNightAudit, runNightAudit, { businessDate: D1 }, ctx(f));
		expect(await amounts(f)).toEqual([[D1, 10000, 11000]]);

		await modify(f, { adults: 5 });
		expect(await items(f)).toHaveLength(3);
		expect(await amounts(f)).toEqual([[D1, 12500, 13750]]);

		await executeCommand(RunNightAudit, runNightAudit, { businessDate: D2 }, ctx(f));
		expect(await amounts(f)).toEqual([
			[D1, 12500, 13750],
			[D2, 12500, 13750]
		]);
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(27500);
		await expectFoliosBalanced(f);
	});

	it('a day rate changed after booking does not move charged nights; only the extra is added', async () => {
		const f = await inHouse();
		await db.update(roomType).set({ baseRateCents: 20000 }).where(eq(roomType.id, f.typeId));
		await expect(modify(f, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 41250 });
		expect((await nights(f)).map((n) => [n.baseCents, n.rateCents])).toEqual(Array(3).fill([10000, 12500]));
		expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 12500, 13750]));

		// Asking to re-price takes today's rate, and the bill follows.
		await expect(modify(f, { repriceExisting: true })).resolves.toMatchObject({ quotedTotalCents: 74250 });
		expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 22500, 24750]));
		await expectFoliosBalanced(f);
	});

	it('a night transferred to a split folio is corrected on that folio', async () => {
		const f = await inHouse();
		const company = await split(f);
		await transfer(f, (await liveRoom(f))[0]!.id, company);
		await modify(f, { adults: 5 });
		expect((await liveRoom(f)).map((i) => [i.serviceDate, i.folioId, i.totalCents])).toEqual([
			[D1, company, 13750],
			[D2, f.folioId, 13750],
			[D3, f.folioId, 13750]
		]);
		expect((await folioRow(company)).totalChargesCents).toBe(13750);
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(27500);
		await expectFoliosBalanced(f);
	});

	it('a settled folio keeps its line and night rate, and that night counts at the amount charged', async () => {
		const f = await inHouse();
		const company = await split(f);
		await transfer(f, (await liveRoom(f))[0]!.id, company);
		// Only check-out settles a folio in the app; the status is set directly to get this state in-house.
		await db.update(folio).set({ status: 'SETTLED' }).where(eq(folio.id, company));
		const [nightBefore] = await nights(f);
		const settledBefore = (await items(f)).filter((i) => i.folioId === company);

		await expect(modify(f, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 38500 });
		const [first, second, third] = await nights(f);
		expect(first).toEqual(nightBefore);
		expect([second!.rateCents, third!.rateCents]).toEqual([12500, 12500]);
		expect((await items(f)).filter((i) => i.folioId === company)).toEqual(settledBefore);
		expect((await folioRow(company)).totalChargesCents).toBe(11000);
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(27500);
		await expectFoliosBalanced(f);
	});

	it('a change that leaves the amounts the same posts nothing', async () => {
		const f = await inHouse({ extraAdultCents: 0 });
		const before = await items(f);
		await expect(modify(f, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 33000 });
		expect(await items(f)).toEqual(before);
		expect((await nights(f)).map((n) => n.extraAdults)).toEqual([1, 1, 1]);
	});

	it('a per-person tax is corrected even when the extra charge is 0', async () => {
		const f = await inHouse({
			extraAdultCents: 0,
			configure: async (fx) => {
				await db.update(property).set({ taxRateBp: 0 }).where(eq(property.id, fx.propertyId));
				await executeCommand(UpsertTaxRule, upsertTaxRule, { name: 'City tax', kind: 'PER_PERSON_NIGHT', amountCents: 150, appliesTo: 'ROOM' }, ctx(fx));
			}
		});
		expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 10000, 10600]));
		await expect(modify(f, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 32250 });
		expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 10000, 10750]));
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(32250);
		await expectFoliosBalanced(f);
	});

	it('a date-only change posts nothing', async () => {
		const f = await inHouse();
		const before = await items(f);
		await expect(modify(f, { checkOut: '2030-03-05' })).resolves.toMatchObject({ quotedTotalCents: 44000 });
		expect(await items(f)).toEqual(before);
	});

	it('nights without a breakdown are corrected from the booked rate, up and down', async () => {
		const f = await inHouse({
			adults: 5,
			beforeCheckIn: (id) =>
				db
					.update(reservationNight)
					.set({ baseCents: null, extraAdults: null, extraAdultCents: null, extraChildren: null, extraChildCents: null })
					.where(eq(reservationNight.reservationId, id))
		});
		expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 12500, 13750]));
		await modify(f, { adults: 6 });
		expect((await nights(f)).map((n) => [n.baseCents, n.extraAdults, n.rateCents])).toEqual(Array(3).fill([10000, 2, 15000]));
		expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 15000, 16500]));
		await modify(f, { adults: 4 });
		expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 10000, 11000]));
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(33000);
		await expectFoliosBalanced(f);
	});

	it('a re-posted night keeps the room label of the voided line after a room move', async () => {
		const f = await inHouse();
		await executeCommand(MoveRoom, moveRoom, { reservationId: f.reservationId, roomUnitId: f.types[0]!.units[1]!.id, reason: 'Noise' }, ctx(f));
		await modify(f, { adults: 5 });
		expect((await liveRoom(f)).map((i) => i.description)).toEqual(
			[D1, D2, D3].map((d) => `Room 101 · Night of ${d} · base rate 100.00 + 1 additional adult × 25.00`)
		);
	});

	describe('after a move to another room type', () => {
		/** Moved from Std (100.00) to Suite (200.00); Suite sleeps 5, its plan includes 5 guests and adds 90.00 per adult. */
		async function moved(opts: { suitePlan?: boolean; booked?: 'plan' | 'none' } = {}) {
			const f = await inHouse({ booked: opts.booked, types: [['Std', 10000, 2], ['Suite', 20000, 1]] });
			const suite = f.types[1]!;
			await db.update(roomType).set({ maxOccupancy: 5, baseOccupancy: 4 }).where(eq(roomType.id, suite.id));
			if (opts.suitePlan !== false) {
				await executeCommand(
					UpsertRatePlan,
					upsertRatePlan,
					{ roomTypeId: suite.id, name: 'Flexible', code: 'FLEX', includedOccupancy: 5, extraAdultCents: 9000, extraChildCents: 9000, isDefault: true },
					ctx(f)
				);
			}
			await executeCommand(MoveRoom, moveRoom, { reservationId: f.reservationId, roomUnitId: suite.units[0]!.id, reason: 'AC broken' }, ctx(f));
			return f;
		}
		const planOf = async (f: Stay) => (await db.select().from(reservation).where(eq(reservation.id, f.reservationId)))[0]!.ratePlanId;

		for (const suitePlan of [true, false]) {
			it(`guests can change at the booked rate terms (new type ${suitePlan ? 'has its own plans' : 'has no plans'})`, async () => {
				const f = await moved({ suitePlan });
				const plan = await planOf(f);
				await expect(modify(f, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 41250 });
				expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 12500, 13750]));
				expect(await planOf(f)).toBe(plan);
				await expectFoliosBalanced(f);
			});
		}

		it('an added night uses the day rate of the new type and ignores date prices of the old one', async () => {
			const f = await moved();
			await db.insert(ratePlanDaily).values({ ratePlanId: (await planOf(f))!, date: OUT, rateOverrideCents: 100, isClosed: true });
			await expect(modify(f, { checkOut: '2030-03-05' })).resolves.toMatchObject({ quotedTotalCents: 33000 + 22000 });
			expect((await nights(f)).map((n) => n.rateCents)).toEqual([10000, 10000, 10000, 20000]);
		});

		it('a booking without a rate plan keeps having no extra charges', async () => {
			const f = await moved({ booked: 'none' });
			expect(await planOf(f)).toBeNull();
			await expect(modify(f, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 33000 });
			expect(await planOf(f)).toBeNull();
		});

		it('the limit of the new type applies', async () => {
			const f = await moved();
			// Std sleeps 6, Suite 5.
			await expect(modify(f, { adults: 6 })).rejects.toMatchObject({ code: 'VALIDATION' });
		});

		it('re-pricing on request charges every night at the day rate of the new type', async () => {
			const f = await moved();
			await expect(modify(f, { repriceExisting: true })).resolves.toMatchObject({ quotedTotalCents: 66000 });
			expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 20000, 22000]));
			await expectFoliosBalanced(f);
		});

		it('the reservation page gets the terms of the booked plan', async () => {
			const f = await moved();
			const view = await executeQuery(GetReservation, getReservation, { reservationId: f.reservationId }, ctx(f));
			expect(view.reservation.ratePlan).toMatchObject({ id: await planOf(f), includedOccupancy: 4, extraAdultCents: 2500, extraChildCents: 1000 });
		});
	});

	it('a disabled rate plan still applies to the bookings made with it, but cannot be chosen', async () => {
		const f = await inHouse();
		const booked = (await db.select().from(reservation).where(eq(reservation.id, f.reservationId)))[0]!.ratePlanId!;
		const later = await executeCommand(CreateReservation, createFrontDeskReservation, { roomTypeId: f.typeId, checkIn: '2030-05-01', checkOut: '2030-05-02', adults: 4, guest }, ctx(f));
		const alt = await executeCommand(UpsertRatePlan, upsertRatePlan, { roomTypeId: f.typeId, name: 'Alt', code: 'ALT', includedOccupancy: 4, isDefault: true }, ctx(f));
		await db.update(ratePlan).set({ active: false }).where(eq(ratePlan.id, booked));

		await expect(modify(f, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 41250 });
		// Before arrival the form sends the booked plan along.
		const change = (input: Record<string, unknown>) => executeCommand(ModifyReservation, modifyReservation, { reservationId: later.reservationId, ...input }, ctx(f));
		await expect(change({ adults: 5, ratePlanId: booked })).resolves.toMatchObject({ quotedTotalCents: 13750 });
		await change({ ratePlanId: alt.ratePlanId });
		await expect(change({ ratePlanId: booked })).rejects.toMatchObject({ code: 'VALIDATION' });
	});

	it('a manually voided night is re-priced but not posted again', async () => {
		const f = await inHouse();
		await executeCommand(VoidItem, voidItem, { itemId: (await liveRoom(f))[1]!.id, reason: 'Goodwill' }, ctx(f));
		await expect(modify(f, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 41250 });
		expect((await nights(f)).map((n) => n.rateCents)).toEqual([12500, 12500, 12500]);
		expect((await liveRoom(f)).map((i) => i.serviceDate)).toEqual([D1, D3]);
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(27500);

		await expect(executeCommand(PostRoomCharges, postRoomCharges, { reservationId: f.reservationId }, ctx(f))).resolves.toEqual({ posted: 1 });
		expect((await folioRow(f.folioId)).totalChargesCents).toBe(41250);
		await expectFoliosBalanced(f);
	});

	it('an over-limit party change is rejected and leaves the bill untouched', async () => {
		const f = await inHouse();
		const before = await items(f);
		await expect(modify(f, { adults: 7 })).rejects.toMatchObject({ code: 'VALIDATION' });
		expect(await items(f)).toEqual(before);
		expect(await quoted(f)).toBe(33000);
	});

	describe('modify running at the same time as transfer-item', () => {
		it('both succeed when the transferred line is not a room night', async () => {
			const f = await inHouse();
			const company = await split(f);
			let { itemId } = await executeCommand(PostCharge, postCharge, { folioId: f.folioId, line: { kind: 'custom', category: 'MINIBAR', description: 'Beer', unitPriceCents: 700 } }, ctx(f));
			let target = company;
			for (let round = 0; round < 8; round++) {
				const [moved] = await Promise.all([transfer(f, itemId, target), modify(f, { adults: round % 2 ? 4 : 5 })]);
				itemId = moved.newItemId;
				target = target === company ? f.folioId : company;
			}
			expect(await amounts(f)).toEqual([D1, D2, D3].map((d) => [d, 10000, 11000]));
			await expectFoliosBalanced(f);
		});

		it('on a charged night neither deadlocks and the night is billed exactly once', async () => {
			const f = await inHouse();
			const company = await split(f);
			for (let round = 0; round < 8; round++) {
				const party = round % 2 ? 4 : 5;
				const night = (await liveRoom(f))[0]!;
				const [moved, modified] = await Promise.allSettled([transfer(f, night.id, night.folioId === company ? f.folioId : company), modify(f, { adults: party })]);
				expect(modified.status === 'rejected' ? String((modified.reason as Error).cause ?? modified.reason) : 'fulfilled').toBe('fulfilled');
				// The transfer may lose: the modify voided the line first. Anything else (e.g. a deadlock) fails here.
				if (moved.status === 'rejected') {
					expect(moved.reason).toBeInstanceOf(DomainError);
					expect((moved.reason as DomainError).code).toBe('CONFLICT');
				}
				const total = party === 5 ? 13750 : 11000;
				expect((await liveRoom(f)).map((i) => i.totalCents)).toEqual([total, total, total]);
				await expectFoliosBalanced(f);
			}
		});
	});
});
