/**
 * Occupancy limits and additional-guest charges: limits, prices, stored breakdown, read models,
 * bookings made before the change. Bill correction lives in occupancy-billing.integration.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { DB } from './db/client';
import { auditEvent, booking, folio, folioItem, property, reservation, reservationNight, roomInventoryDaily, roomType, roomUnit } from './db/schema';
import { executeCommand, executePublicCommand, executePublicQuery, executeQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { stayLines } from '$lib/shared/domain/price-lines';
import { CreateBooking } from '$lib/features/booking-engine/create-booking/contract';
import { makeCreateBooking } from '$lib/features/booking-engine/create-booking/handler.server';
import { SearchAvailability } from '$lib/features/booking-engine/search-availability/contract';
import { searchAvailability } from '$lib/features/booking-engine/search-availability/handler.server';
import { GetHotel } from '$lib/features/booking-engine/get-hotel/contract';
import { getHotel } from '$lib/features/booking-engine/get-hotel/handler.server';
import { GetConfirmation } from '$lib/features/booking-engine/get-confirmation/contract';
import { getConfirmation } from '$lib/features/booking-engine/get-confirmation/handler.server';
import { CreateReservation } from '$lib/features/reservations/create-reservation/contract';
import { createFrontDeskReservation } from '$lib/features/reservations/create-reservation/handler.server';
import { ModifyReservation } from '$lib/features/reservations/modify-reservation/contract';
import { modifyReservation } from '$lib/features/reservations/modify-reservation/handler.server';
import { MoveRoom } from '$lib/features/reservations/move-room/contract';
import { moveRoom } from '$lib/features/reservations/move-room/handler.server';
import { GetReservation } from '$lib/features/reservations/get-reservation/contract';
import { getReservation } from '$lib/features/reservations/get-reservation/handler.server';
import { CheckIn } from '$lib/features/front-desk/check-in/contract';
import { makeCheckIn } from '$lib/features/front-desk/check-in/handler.server';
import { RunNightAudit } from '$lib/features/folio/run-night-audit/contract';
import { runNightAudit } from '$lib/features/folio/run-night-audit/handler.server';
import { IngestOtaReservation } from '$lib/features/channels/ingest-ota-webhook/contract';
import { ingestOtaReservation } from '$lib/features/channels/ingest-ota-webhook/handler.server';
import { UpsertChannelMapping } from '$lib/features/channels/upsert-mapping/contract';
import { upsertChannelMapping } from '$lib/features/channels/upsert-mapping/handler.server';
import { UpsertRatePlan } from '$lib/features/setup/upsert-rate-plan/contract';
import { upsertRatePlan } from '$lib/features/setup/upsert-rate-plan/handler.server';
import { UpsertTaxRule } from '$lib/features/setup/upsert-tax-rule/contract';
import { upsertTaxRule } from '$lib/features/setup/upsert-tax-rule/handler.server';
import { UpdateRoomType } from '$lib/features/setup/update-room-type/contract';
import { updateRoomType } from '$lib/features/setup/update-room-type/handler.server';
import { guest, makeProperty, NOW, openTestDb, TEST_DB_URL, TEST_PII_KEYRING, TODAY, type Fixture } from './testkit';

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const checkIn = makeCheckIn(() => TEST_PII_KEYRING);
// A high booking cap: these tests are about occupancy, not the unpaid-booking limit.
const createBooking = makeCreateBooking(100);
const DAY = '2030-04-10';
const NEXT = '2030-04-11';
const ctx = (f: Fixture) => ({ db, actor: f.admin, now: NOW });

interface Setup extends Fixture {
	typeId: string;
	planId: string;
}

const planInput = (roomTypeId: string, extraAdultCents = 2500, extraChildCents = 1000) => ({
	roomTypeId,
	name: 'Flexible',
	code: 'FLEX',
	includedOccupancy: 4,
	extraAdultCents,
	extraChildCents,
	isDefault: true
});

/** Std: 100.00 a night, 10% tax, sleeps 6, 4 included, +25.00 adult, +10.00 child. Small: sleeps 3. */
async function setup(): Promise<Setup> {
	const f = await makeProperty(db, [['Std', 10000, 3], ['Small', 8000, 1]]);
	const typeId = f.types[0]!.id;
	await db.update(roomType).set({ maxOccupancy: 6, baseOccupancy: 4 }).where(eq(roomType.id, typeId));
	const { ratePlanId } = await executeCommand(UpsertRatePlan, upsertRatePlan, planInput(typeId), ctx(f));
	return { ...f, typeId, planId: ratePlanId };
}

const limits = (f: Setup, maxOccupancy: number, maxAdults: number | null = null, maxChildren: number | null = null) =>
	executeCommand(UpdateRoomType, updateRoomType, { roomTypeId: f.typeId, occupancy: { maxOccupancy, maxAdults, maxChildren } }, ctx(f));

const search = (f: Setup, adults: number, children = 0) =>
	executePublicQuery(SearchAvailability, searchAvailability, { property: f.slug, checkIn: DAY, checkOut: NEXT, adults: String(adults), children: String(children) }, { db, now: NOW });

const bookRooms = (f: Setup, rooms: { adults: number; children?: number }[], expectedTotalCents: number) =>
	executePublicCommand(
		CreateBooking,
		createBooking,
		{ property: f.slug, checkIn: DAY, checkOut: NEXT, rooms: rooms.map((r) => ({ roomTypeId: f.typeId, ...r })), guest, expectedTotalCents },
		{ db, now: NOW, account: f.account }
	);

const frontDesk = (f: Setup, adults: number, children = 0, checkInDate = DAY, checkOut = NEXT) =>
	executeCommand(CreateReservation, createFrontDeskReservation, { roomTypeId: f.typeId, checkIn: checkInDate, checkOut, adults, children, guest }, ctx(f));

const modify = (f: Setup, reservationId: string, change: Record<string, unknown>) =>
	executeCommand(ModifyReservation, modifyReservation, { reservationId, ...change }, ctx(f));

const nightsOfRes = (reservationId: string) =>
	db.select().from(reservationNight).where(eq(reservationNight.reservationId, reservationId)).orderBy(asc(reservationNight.date));

const resRow = async (id: string) => (await db.select().from(reservation).where(eq(reservation.id, id)))[0]!;

const firstResOf = async (f: Setup) => (await db.select().from(reservation).where(eq(reservation.propertyId, f.propertyId)))[0]!;

/** A night as booked before migration 0015: same rate, no breakdown. */
const forgetBreakdown = (reservationId: string, date?: string) =>
	db
		.update(reservationNight)
		.set({ baseCents: null, extraAdults: null, extraAdultCents: null, extraChildren: null, extraChildCents: null })
		.where(and(eq(reservationNight.reservationId, reservationId), date ? eq(reservationNight.date, date) : undefined));

async function snapshot(f: Setup) {
	const inv = await db
		.select({ type: roomInventoryDaily.roomTypeId, date: roomInventoryDaily.date, sold: roomInventoryDaily.soldCount })
		.from(roomInventoryDaily)
		.innerJoin(roomType, eq(roomType.id, roomInventoryDaily.roomTypeId))
		.where(eq(roomType.propertyId, f.propertyId))
		.orderBy(asc(roomInventoryDaily.roomTypeId), asc(roomInventoryDaily.date));
	const reservations = await db.select().from(reservation).where(eq(reservation.propertyId, f.propertyId)).orderBy(asc(reservation.id));
	const bookings = await db.select({ id: booking.id }).from(booking).where(eq(booking.propertyId, f.propertyId));
	const audits = await db.select({ id: auditEvent.id }).from(auditEvent).where(eq(auditEvent.propertyId, f.propertyId));
	return {
		sold: inv.filter((r) => r.sold > 0),
		reservations: reservations.map((r) => [r.id, r.adults, r.children, r.quotedTotalCents, r.roomTypeId, r.roomUnitId, r.checkOut]),
		bookings: bookings.length,
		audits: audits.length
	};
}

async function domainError(p: Promise<unknown>, code: DomainError['code']): Promise<DomainError> {
	const e = await p.then(
		() => null,
		(x: unknown) => x
	);
	expect(e).toBeInstanceOf(DomainError);
	expect((e as DomainError).code).toBe(code);
	return e as DomainError;
}

const TOTAL_MSG = 'Guest limit exceeded: up to 6 guests per room, adults and children together';

describe.skipIf(!TEST_DB_URL)('occupancy limits and nightly breakdown (integration)', () => {
	describe('price of one night, 10% tax', () => {
		it.each([
			{ label: 'under the included count', adults: 3, children: 0, xa: 0, xc: 0, total: 11000 },
			{ label: 'exactly at the included count', adults: 4, children: 0, xa: 0, xc: 0, total: 11000 },
			{ label: 'one additional adult', adults: 5, children: 0, xa: 1, xc: 0, total: 13750 },
			{ label: 'two additional adults', adults: 6, children: 0, xa: 2, xc: 0, total: 16500 },
			{ label: 'one additional child', adults: 4, children: 1, xa: 0, xc: 1, total: 12100 },
			{ label: 'adults fill included places first', adults: 3, children: 2, xa: 0, xc: 1, total: 12100 },
			{ label: 'additional adult and child', adults: 5, children: 1, xa: 1, xc: 1, total: 14850 }
		])('$label: $adults adults + $children children cost $total', async ({ adults, children, xa, xc, total }) => {
			const f = await setup();
			const offer = (await search(f, adults, children)).offers.find((o) => o.roomTypeId === f.typeId)!;
			expect(offer.bookable).toBe(true);
			expect(offer.quote.totalCents).toBe(total);
			const rate = 10000 + xa * 2500 + xc * 1000;
			const breakdown = { baseCents: 10000, extraAdults: xa, extraAdultCents: 2500, extraChildren: xc, extraChildCents: 1000 };
			expect(offer.quote.nights).toEqual([{ date: DAY, rateCents: rate, ...breakdown }]);
			expect(offer.quote.taxCents).toBe(rate / 10);

			const ack = await bookRooms(f, [{ adults, children }], total);
			expect(ack.totalCents).toBe(total);
			const res = await firstResOf(f);
			expect(res.quotedTotalCents).toBe(total);
			const [night] = await nightsOfRes(res.id);
			expect(night).toEqual({ reservationId: res.id, date: DAY, rateCents: rate, ...breakdown });
			const sum = night!.baseCents! + night!.extraAdults! * night!.extraAdultCents! + night!.extraChildren! * night!.extraChildCents!;
			expect(sum + sum / 10).toBe(total);
		});

		it('with a 12% price-inclusive tax the total is the rate and the lines add up to it', async () => {
			const f = await setup();
			await db.update(property).set({ taxRateBp: 0 }).where(eq(property.id, f.propertyId));
			await executeCommand(UpsertTaxRule, upsertTaxRule, { name: 'VAT', kind: 'PERCENT', rateBp: 1200, appliesTo: 'ROOM', inclusive: true }, ctx(f));
			const offer = (await search(f, 5, 1)).offers.find((o) => o.roomTypeId === f.typeId)!;
			expect([offer.quote.subtotalCents, offer.quote.taxCents, offer.quote.totalCents]).toEqual([12054, 1446, 13500]);
			expect(offer.quote.taxes).toEqual([expect.objectContaining({ name: 'VAT', amountCents: 1446, inclusive: true })]);
			expect(stayLines(offer.quote.nights).map((l) => [l.kind, l.amountCents])).toEqual([
				['BASE', 10000],
				['EXTRA_ADULTS', 2500],
				['EXTRA_CHILDREN', 1000]
			]);
			expect((await bookRooms(f, [{ adults: 5, children: 1 }], 13500)).totalCents).toBe(13500);
		});
	});

	describe('over the limit', () => {
		it.each([
			{ adults: 7, children: 0 },
			{ adults: 5, children: 2 }
		])('$adults adults + $children children are rejected everywhere and write nothing', async ({ adults, children }) => {
			const f = await setup();
			const existing = await frontDesk(f, 2);
			const before = await snapshot(f);

			const offer = (await search(f, adults, children)).offers.find((o) => o.roomTypeId === f.typeId)!;
			expect([offer.bookable, offer.unavailableReason, offer.message]).toEqual([false, 'OCCUPANCY', TOTAL_MSG]);
			for (const attempt of [
				() => bookRooms(f, [{ adults, children }], 11000),
				() => frontDesk(f, adults, children),
				() => modify(f, existing.reservationId, { adults, children })
			]) {
				expect((await domainError(attempt(), 'VALIDATION')).message).toBe(`Std: ${TOTAL_MSG}`);
			}
			expect(await snapshot(f)).toEqual(before);
			expect((await nightsOfRes(existing.reservationId))[0]!.rateCents).toBe(10000);
		});

		it('one room over the limit in a two-room booking creates neither', async () => {
			const f = await setup();
			await domainError(bookRooms(f, [{ adults: 2 }, { adults: 7 }], 22000), 'VALIDATION');
			expect(await snapshot(f)).toEqual({ sold: [], reservations: [], bookings: 0, audits: 1 }); // 1 = the rate plan
		});

		it('an adults cap rejects a party that is under the total', async () => {
			const f = await setup();
			await limits(f, 6, 2);
			expect((await domainError(frontDesk(f, 3), 'VALIDATION')).message).toBe('Std: Adult limit exceeded: up to 2 adults per room');
			await expect(frontDesk(f, 2, 4)).resolves.toMatchObject({ totalCents: 13200 });
		});

		it('a children cap of 0 rejects one child', async () => {
			const f = await setup();
			await limits(f, 6, null, 0);
			expect((await domainError(frontDesk(f, 1, 1), 'VALIDATION')).message).toBe('Std: No children in this room');
		});

		it('caps of 2 adults and 2 children take exactly 2 + 2', async () => {
			const f = await setup();
			await limits(f, 6, 2, 2);
			await expect(frontDesk(f, 2, 2)).resolves.toMatchObject({ totalCents: 11000 });
			expect((await domainError(frontDesk(f, 2, 3), 'VALIDATION')).message).toBe('Std: Child limit exceeded: up to 2 children per room');
		});

		it('an OTA sale over the limit is rejected and creates no reservation', async () => {
			const f = await setup();
			const ext = `EXT-${randomUUID().slice(0, 8)}`;
			await executeCommand(UpsertChannelMapping, upsertChannelMapping, { roomTypeId: f.typeId, channelName: 'BOOKING_COM', externalRoomId: ext, active: true }, ctx(f));
			const event = { event: 'NEW', channel: 'BOOKING_COM', externalReservationId: 'B-7', externalRoomId: ext, checkIn: DAY, checkOut: NEXT, adults: 7, guest };
			await domainError(executePublicCommand(IngestOtaReservation, ingestOtaReservation, event, { db, now: NOW }), 'VALIDATION');
			const after = await snapshot(f);
			expect([after.reservations, after.sold]).toEqual([[], []]);
		});
	});

	describe('modifying', () => {
		it('4 → 5 adults re-prices the night and rewrites the breakdown', async () => {
			const f = await setup();
			const r = await frontDesk(f, 4);
			await expect(modify(f, r.reservationId, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 13750 });
			expect((await nightsOfRes(r.reservationId))[0]).toMatchObject({ rateCents: 12500, baseCents: 10000, extraAdults: 1, extraAdultCents: 2500, extraChildren: 0, extraChildCents: 1000 });
		});

		it('before arrival a party change uses the current day rate', async () => {
			const f = await setup();
			const r = await frontDesk(f, 4);
			await db.update(roomType).set({ baseRateCents: 20000 }).where(eq(roomType.id, f.typeId));
			await expect(modify(f, r.reservationId, { adults: 5 })).resolves.toMatchObject({ quotedTotalCents: 24750 });
			expect((await nightsOfRes(r.reservationId))[0]).toMatchObject({ rateCents: 22500, baseCents: 20000, extraAdults: 1, extraAdultCents: 2500 });
		});

		it('a change of room type checks the limit of the new type', async () => {
			const f = await setup();
			const r = await frontDesk(f, 4);
			const before = await snapshot(f);
			const small = f.types[1]!.id;
			expect((await domainError(modify(f, r.reservationId, { roomTypeId: small }), 'VALIDATION')).message).toBe(
				'Small: Guest limit exceeded: up to 3 guests per room, adults and children together'
			);
			expect(await snapshot(f)).toEqual(before);
			await expect(modify(f, r.reservationId, { roomTypeId: small, adults: 3 })).resolves.toMatchObject({ quotedTotalCents: 8800 });
		});
	});

	describe('bookings made before the change', () => {
		it('over a lowered maximum: the departure can move; the old night stays as booked', async () => {
			const f = await setup();
			const r = await frontDesk(f, 5);
			await forgetBreakdown(r.reservationId);
			await limits(f, 4);

			await expect(modify(f, r.reservationId, { checkOut: '2030-04-12' })).resolves.toMatchObject({ quotedTotalCents: 27500 });
			const [old, added] = await nightsOfRes(r.reservationId);
			expect(old).toMatchObject({ rateCents: 12500, baseCents: null, extraAdults: null, extraAdultCents: null, extraChildren: null, extraChildCents: null });
			expect(added).toMatchObject({ rateCents: 12500, baseCents: 10000, extraAdults: 1, extraAdultCents: 2500 });

			const before = await snapshot(f);
			await domainError(modify(f, r.reservationId, { adults: 4, children: 1 }), 'VALIDATION');
			expect(await snapshot(f)).toEqual(before);

			// Re-price only and rate plan only: the party did not change, so the limit is not checked.
			await expect(modify(f, r.reservationId, { repriceExisting: true })).resolves.toMatchObject({ quotedTotalCents: 27500 });
			const alt = await executeCommand(UpsertRatePlan, upsertRatePlan, { ...planInput(f.typeId, 3000), name: 'Alt', code: 'ALT', isDefault: false }, ctx(f));
			await expect(modify(f, r.reservationId, { ratePlanId: alt.ratePlanId })).resolves.toMatchObject({ quotedTotalCents: 28600 });

			await expect(modify(f, r.reservationId, { adults: 4 })).resolves.toMatchObject({ quotedTotalCents: 22000 });
		});

		it('changing the plan charges leaves stored nights and the quoted total alone', async () => {
			const f = await setup();
			const r = await frontDesk(f, 5, 1);
			const before = await nightsOfRes(r.reservationId);
			await executeCommand(UpsertRatePlan, upsertRatePlan, { id: f.planId, ...planInput(f.typeId, 9000, 8000) }, ctx(f));
			expect(await nightsOfRes(r.reservationId)).toEqual(before);
			expect((await resRow(r.reservationId)).quotedTotalCents).toBe(14850);
		});

		it('the database refuses a rate change that leaves the breakdown behind', async () => {
			const f = await setup();
			const r = await frontDesk(f, 5);
			await expect(db.execute(sql`UPDATE reservation_night SET rate_cents = 1 WHERE reservation_id = ${r.reservationId}`)).rejects.toMatchObject({
				cause: expect.objectContaining({ code: '23514' })
			});
		});
	});

	describe('read models', () => {
		it('the hotel page shows each type limit and its caps', async () => {
			const f = await setup();
			await limits(f, 6, 4, 2);
			const hotel = await executePublicQuery(GetHotel, getHotel, { property: f.slug }, { db, now: NOW });
			const pick = (name: string) => {
				const t = hotel.roomTypes.find((x) => x.name === name)!;
				return [t.maxOccupancy, t.maxAdults, t.maxChildren];
			};
			expect(pick('Std')).toEqual([6, 4, 2]);
			expect(pick('Small')).toEqual([3, null, null]);
		});

		it('confirmation and reservation detail return the breakdown, null on old nights, with type limits and plan terms', async () => {
			const f = await setup();
			await limits(f, 6, 5, 2);
			const ack = await executePublicCommand(
				CreateBooking,
				createBooking,
				{ property: f.slug, checkIn: DAY, checkOut: '2030-04-12', rooms: [{ roomTypeId: f.typeId, adults: 5, children: 1 }], guest, expectedTotalCents: 29700 },
				{ db, now: NOW, account: f.account }
			);
			const res = await firstResOf(f);
			await forgetBreakdown(res.id, DAY);
			const nights = [
				{ date: DAY, rateCents: 13500, baseCents: null, extraAdults: null, extraAdultCents: null, extraChildren: null, extraChildCents: null },
				{ date: NEXT, rateCents: 13500, baseCents: 10000, extraAdults: 1, extraAdultCents: 2500, extraChildren: 1, extraChildCents: 1000 }
			];

			const confirmation = await executePublicQuery(GetConfirmation, getConfirmation, { property: f.slug, code: ack.confirmationCode, lastName: guest.lastName }, { db, now: NOW });
			expect(confirmation.rooms[0]!.nights).toEqual(nights);
			expect(confirmation.totalCents).toBe(29700);

			const detail = await executeQuery(GetReservation, getReservation, { reservationId: res.id }, ctx(f));
			expect(detail.reservation.nightRates).toEqual(nights);
			const type = detail.roomTypes.find((t) => t.id === f.typeId)!;
			expect([type.maxOccupancy, type.maxAdults, type.maxChildren]).toEqual([6, 5, 2]);
			expect(type.plans).toEqual([{ id: f.planId, name: 'Flexible', includedOccupancy: 4, extraAdultCents: 2500, extraChildCents: 1000 }]);
		});
	});

	describe('room move', () => {
		async function inHouse(f: Setup, adults: number) {
			const r = await frontDesk(f, adults, 0, TODAY, '2030-03-03');
			await executeCommand(CheckIn, checkIn, { reservationId: r.reservationId, roomUnitId: f.types[0]!.units[0]!.id, idDocumentType: 'ID', idDocumentNumber: '1234' }, ctx(f));
			return r.reservationId;
		}
		const move = (f: Setup, reservationId: string, roomUnitId: string) =>
			executeCommand(MoveRoom, moveRoom, { reservationId, roomUnitId, reason: 'Air conditioning' }, ctx(f));

		it('into a type that is too small is rejected and changes nothing', async () => {
			const f = await setup();
			const id = await inHouse(f, 4);
			const before = await snapshot(f);
			const units = () => db.select().from(roomUnit).where(eq(roomUnit.propertyId, f.propertyId)).orderBy(asc(roomUnit.id));
			const unitsBefore = await units();
			expect((await domainError(move(f, id, f.types[1]!.units[0]!.id), 'VALIDATION')).message).toBe(
				'Small: Guest limit exceeded: up to 3 guests per room, adults and children together'
			);
			expect(await snapshot(f)).toEqual(before);
			expect(await units()).toEqual(unitsBefore);
		});

		it('within the same type passes even when the booking is over a lowered limit', async () => {
			const f = await setup();
			const id = await inHouse(f, 5);
			await limits(f, 4);
			const unit = f.types[0]!.units[1]!;
			await expect(move(f, id, unit.id)).resolves.toMatchObject({ roomNumber: unit.roomNumber });
			expect((await resRow(id)).roomUnitId).toBe(unit.id);
		});
	});

	describe('folio posting', () => {
		it('posts one ROOM item per night at the all-in rate; old nights keep the plain description', async () => {
			const f = await setup();
			const r = await frontDesk(f, 5, 0, TODAY, '2030-03-03');
			await forgetBreakdown(r.reservationId, TODAY);
			const unit = f.types[0]!.units[0]!;
			await executeCommand(CheckIn, checkIn, { reservationId: r.reservationId, roomUnitId: unit.id, idDocumentType: 'ID', idDocumentNumber: '1234' }, ctx(f));
			for (const businessDate of [TODAY, '2030-03-02', '2030-03-02']) await executeCommand(RunNightAudit, runNightAudit, { businessDate }, ctx(f));

			const [fo] = await db.select().from(folio).where(eq(folio.reservationId, r.reservationId));
			const items = await db.select().from(folioItem).where(eq(folioItem.folioId, fo!.id)).orderBy(asc(folioItem.serviceDate));
			expect(items.map((i) => [i.type, i.unitPriceCents, i.totalCents, i.description])).toEqual([
				['ROOM', 12500, 13750, `Room ${unit.roomNumber} · Night of ${TODAY}`],
				['ROOM', 12500, 13750, `Room ${unit.roomNumber} · Night of 2030-03-02 · base rate 100.00 + 1 additional adult × 25.00`]
			]);
			expect(fo!.totalChargesCents).toBe((await resRow(r.reservationId)).quotedTotalCents);
			expect(fo!.totalChargesCents).toBe(27500);
		});
	});
});
