/**
 * Room-type guest limits in setup: defaults, validation, independent saves, the maximum against rate plans
 * (also under concurrency), tenant scope and permissions.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';
import type { DB } from './db/client';
import { auditEvent, ratePlan, roomType } from './db/schema';
import { executeCommand, executeQuery } from './cqrs/execute';
import { DomainError } from './cqrs/errors';
import { makeProperty, NOW, openTestDb, TEST_DB_URL, type Fixture } from './testkit';
import { CreateRoomType } from '$lib/features/setup/create-room-type/contract';
import { createRoomType } from '$lib/features/setup/create-room-type/handler.server';
import { UpdateRoomType } from '$lib/features/setup/update-room-type/contract';
import { updateRoomType } from '$lib/features/setup/update-room-type/handler.server';
import { UpsertRatePlan } from '$lib/features/setup/upsert-rate-plan/contract';
import { upsertRatePlan } from '$lib/features/setup/upsert-rate-plan/handler.server';
import { GetSetup } from '$lib/features/setup/get-setup/contract';
import { getSetup } from '$lib/features/setup/get-setup/handler.server';

let db: DB;
let close: () => Promise<void>;
beforeAll(() => {
	if (TEST_DB_URL) ({ db, close } = openTestDb());
});
afterAll(async () => close?.());

const ctx = (f: Fixture) => ({ db, actor: f.admin, now: NOW });

async function failure(p: Promise<unknown>): Promise<DomainError> {
	const e = await p.then(
		() => null,
		(x: unknown) => x
	);
	expect(e).toBeInstanceOf(DomainError);
	return e as DomainError;
}

const create = (f: Fixture, over: Record<string, unknown> = {}) =>
	executeCommand(CreateRoomType, createRoomType, { name: 'Suite', baseRateCents: 20000, ...over }, ctx(f));
const update = (f: Fixture, roomTypeId: string, input: Record<string, unknown>) =>
	executeCommand(UpdateRoomType, updateRoomType, { roomTypeId, ...input }, ctx(f));
const limits = (maxOccupancy: number, maxAdults: number | null = null, maxChildren: number | null = null) => ({
	occupancy: { maxOccupancy, maxAdults, maxChildren }
});

interface PlanInput {
	id?: string;
	code: string;
	includedOccupancy: number;
	active?: boolean;
	isDefault?: boolean;
}

/** Plan name equals its code. */
const savePlan = (f: Fixture, roomTypeId: string, plan: PlanInput) =>
	executeCommand(UpsertRatePlan, upsertRatePlan, { roomTypeId, name: plan.code, ...plan }, ctx(f));

const typeRow = async (id: string) => (await db.select().from(roomType).where(eq(roomType.id, id)))[0]!;
const limitsOf = async (id: string) => {
	const t = await typeRow(id);
	return { base: t.baseOccupancy, max: t.maxOccupancy, maxAdults: t.maxAdults, maxChildren: t.maxChildren };
};
const plansOf = (id: string) => db.select().from(ratePlan).where(eq(ratePlan.roomTypeId, id)).orderBy(asc(ratePlan.code));
const typesOf = (f: Fixture) => db.select().from(roomType).where(eq(roomType.propertyId, f.propertyId));
const audits = (f: Fixture, command: string) =>
	db
		.select()
		.from(auditEvent)
		.where(and(eq(auditEvent.propertyId, f.propertyId), eq(auditEvent.command, command)));

/** A new room type (max 6, Standard plan including 4) in its own property. */
async function suite(over: Record<string, unknown> = {}) {
	const f = await makeProperty(db, []);
	const { roomTypeId } = await create(f, over);
	return { f, roomTypeId };
}

/** Settles into a value so a rejection is never left unhandled while another transaction is still open. */
function track(p: Promise<unknown>) {
	const state = { settled: false };
	const outcome = p.then(
		() => {
			state.settled = true;
			return null;
		},
		(e: unknown) => {
			state.settled = true;
			return e;
		}
	);
	return { state, outcome };
}
const pause = () => new Promise((resolve) => setTimeout(resolve, 400));

describe.skipIf(!TEST_DB_URL)('occupancy setup (integration)', () => {
	describe('creating a room type', () => {
		it('with name and rate only: max 6, 4 included, no caps, and a Standard plan including 4 with no charges', async () => {
			const { f, roomTypeId } = await suite();
			expect(await limitsOf(roomTypeId)).toEqual({ base: 4, max: 6, maxAdults: null, maxChildren: null });
			expect((await plansOf(roomTypeId)).map((p) => [p.code, p.includedOccupancy, p.extraAdultCents, p.extraChildCents, p.isDefault])).toEqual([
				['STD', 4, 0, 0, true]
			]);
			const view = await executeQuery(GetSetup, getSetup, {}, ctx(f));
			expect(view.roomTypes.map((t) => [t.baseOccupancy, t.maxOccupancy, t.maxAdults, t.maxChildren])).toEqual([[4, 6, null, null]]);
			expect(await audits(f, 'setup.createRoomType')).toHaveLength(1);
		});

		it('stores caps up to the maximum and seeds the Standard plan with the included guests, not the maximum', async () => {
			const { f, roomTypeId } = await suite({ baseOccupancy: 2, maxOccupancy: 5, maxAdults: 5, maxChildren: 0 });
			expect(await limitsOf(roomTypeId)).toEqual({ base: 2, max: 5, maxAdults: 5, maxChildren: 0 });
			expect((await plansOf(roomTypeId)).map((p) => p.includedOccupancy)).toEqual([2]);
			const view = await executeQuery(GetSetup, getSetup, {}, ctx(f));
			expect(view.roomTypes.map((t) => [t.maxAdults, t.maxChildren])).toEqual([[5, 0]]);
		});

		it.each([
			['more included guests than the maximum', { baseOccupancy: 7 }, 'baseOccupancy: Included guests cannot be more than the maximum'],
			['a maximum below the default included guests', { maxOccupancy: 3 }, 'baseOccupancy: Included guests cannot be more than the maximum'],
			['an adult cap above the maximum', { maxAdults: 7 }, 'maxAdults: A limit cannot be more than the maximum'],
			['a child cap above the maximum', { maxChildren: 7 }, 'maxChildren: A limit cannot be more than the maximum']
		])('refuses %s and writes nothing', async (_case, over, message) => {
			const f = await makeProperty(db, []);
			const e = await failure(create(f, over));
			expect([e.code, e.message]).toEqual(['VALIDATION', message]);
			expect(await typesOf(f)).toEqual([]);
			expect(await audits(f, 'setup.createRoomType')).toEqual([]);
		});

		it('refuses an adult cap of 0', async () => {
			const f = await makeProperty(db, []);
			expect((await failure(create(f, { maxAdults: 0 }))).code).toBe('VALIDATION');
			expect(await typesOf(f)).toEqual([]);
		});
	});

	describe('updating a room type', () => {
		const content = { description: 'Sea view', bedType: 'King', sizeSqm: 40 };

		it('saves the limits without touching the content', async () => {
			const { f, roomTypeId } = await suite();
			await update(f, roomTypeId, content);
			await expect(update(f, roomTypeId, limits(5, 4, 2))).resolves.toEqual({ roomTypeId });
			expect(await typeRow(roomTypeId)).toMatchObject({ ...content, maxOccupancy: 5, maxAdults: 4, maxChildren: 2, baseOccupancy: 4 });
			expect(await audits(f, 'setup.updateRoomType')).toHaveLength(2);
		});

		it('saves the content without touching the limits', async () => {
			const { f, roomTypeId } = await suite({ baseOccupancy: 3, maxOccupancy: 5, maxAdults: 4, maxChildren: 1 });
			await update(f, roomTypeId, content);
			expect(await typeRow(roomTypeId)).toMatchObject(content);
			expect(await limitsOf(roomTypeId)).toEqual({ base: 3, max: 5, maxAdults: 4, maxChildren: 1 });
		});

		it('clears a cap sent as null', async () => {
			const { f, roomTypeId } = await suite({ maxAdults: 4, maxChildren: 1 });
			await update(f, roomTypeId, limits(6));
			expect(await limitsOf(roomTypeId)).toEqual({ base: 4, max: 6, maxAdults: null, maxChildren: null });
		});

		it.each([
			['nothing besides the id', {}],
			['an adult cap above the maximum', limits(5, 6)],
			['a child cap above the maximum', limits(5, null, 6)],
			['an adult cap of 0', limits(5, 0)],
			['a maximum of 0', limits(0)]
		])('refuses %s and changes nothing', async (_case, input) => {
			const { f, roomTypeId } = await suite();
			const before = await typeRow(roomTypeId);
			expect((await failure(update(f, roomTypeId, input))).code).toBe('VALIDATION');
			expect(await typeRow(roomTypeId)).toEqual(before);
			expect(await audits(f, 'setup.updateRoomType')).toEqual([]);
		});

		it('says there is nothing to change for an empty update', async () => {
			const { f, roomTypeId } = await suite();
			expect((await failure(update(f, roomTypeId, {}))).message).toContain('Nothing to change');
		});
	});

	describe('lowering the maximum against rate plans', () => {
		it('is refused while active plans include more guests, naming them; passes once they are lowered', async () => {
			const { f, roomTypeId } = await suite();
			const { ratePlanId } = await savePlan(f, roomTypeId, { code: 'BIG', includedOccupancy: 5 });
			const before = await typeRow(roomTypeId);

			const e = await failure(update(f, roomTypeId, limits(3)));
			expect([e.code, e.message]).toEqual(['CONFLICT', 'Lower the included guests of these rate plans first: BIG (5), Standard rate (4)']);
			expect(await typeRow(roomTypeId)).toEqual(before);
			expect(await audits(f, 'setup.updateRoomType')).toEqual([]);

			await savePlan(f, roomTypeId, { id: ratePlanId, code: 'BIG', includedOccupancy: 3 });
			const std = (await plansOf(roomTypeId)).find((p) => p.code === 'STD')!;
			await savePlan(f, roomTypeId, { id: std.id, code: 'STD', includedOccupancy: 3, isDefault: true });
			await update(f, roomTypeId, limits(3));
			expect(await limitsOf(roomTypeId)).toEqual({ base: 3, max: 3, maxAdults: null, maxChildren: null });
		});

		it('allows a plan that includes exactly the new maximum', async () => {
			const { f, roomTypeId } = await suite();
			await update(f, roomTypeId, limits(4));
			expect(await limitsOf(roomTypeId)).toEqual({ base: 4, max: 4, maxAdults: null, maxChildren: null });
		});

		it('ignores an inactive plan, which then cannot be switched back on above the maximum', async () => {
			const { f, roomTypeId } = await suite();
			const { ratePlanId } = await savePlan(f, roomTypeId, { code: 'OFF', includedOccupancy: 6, active: false });
			await update(f, roomTypeId, limits(4));
			expect((await typeRow(roomTypeId)).maxOccupancy).toBe(4);

			const e = await failure(savePlan(f, roomTypeId, { id: ratePlanId, code: 'OFF', includedOccupancy: 6, active: true }));
			expect([e.code, e.message]).toEqual(['VALIDATION', 'Suite sleeps at most 4']);
			expect((await plansOf(roomTypeId)).find((p) => p.code === 'OFF')).toMatchObject({ active: false, includedOccupancy: 6 });
		});

		it('lowers the included guests of the type with the maximum, and raising it again changes neither them nor the plans', async () => {
			const { f, roomTypeId } = await suite({ baseOccupancy: 4 });
			const std = (await plansOf(roomTypeId))[0]!;
			await savePlan(f, roomTypeId, { id: std.id, code: 'STD', includedOccupancy: 2, isDefault: true });
			await update(f, roomTypeId, limits(2));
			expect(await limitsOf(roomTypeId)).toEqual({ base: 2, max: 2, maxAdults: null, maxChildren: null });

			const plansBefore = await plansOf(roomTypeId);
			await update(f, roomTypeId, limits(8));
			expect(await limitsOf(roomTypeId)).toEqual({ base: 2, max: 8, maxAdults: null, maxChildren: null });
			expect(await plansOf(roomTypeId)).toEqual(plansBefore);
		});
	});

	describe('a plan save and a lower maximum at the same time', () => {
		const assertWithinMax = async (roomTypeId: string) => {
			const { maxOccupancy } = await typeRow(roomTypeId);
			const above = (await plansOf(roomTypeId)).filter((p) => p.active && p.includedOccupancy > maxOccupancy);
			expect(above).toEqual([]);
		};

		it.each(['new plan', 'raised plan'] as const)('lets exactly one of the two through (%s)', async (kind) => {
			for (let round = 0; round < 8; round++) {
				const { f, roomTypeId } = await suite();
				const existing = kind === 'raised plan' ? await savePlan(f, roomTypeId, { code: 'BIG', includedOccupancy: 4 }) : undefined;
				const plan = () => savePlan(f, roomTypeId, { id: existing?.ratePlanId, code: 'BIG', includedOccupancy: 5 });
				const lower = () => update(f, roomTypeId, limits(4));
				// Alternate which command starts first.
				const results = await Promise.allSettled(round % 2 ? [plan(), lower()] : [lower(), plan()]);

				await assertWithinMax(roomTypeId);
				expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
				const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
				const planWon = (await typeRow(roomTypeId)).maxOccupancy === 6;
				expect((lost.reason as DomainError).code).toBe(planWon ? 'CONFLICT' : 'VALIDATION');
			}
		});

		it('makes the maximum wait for a plan save in progress, then refuses it', async () => {
			const { f, roomTypeId } = await suite();
			const lower = await db.transaction(async (tx) => {
				// What upsertRatePlan holds while it saves.
				await tx.select().from(roomType).where(eq(roomType.id, roomTypeId)).for('share');
				await tx.insert(ratePlan).values({ propertyId: f.propertyId, roomTypeId, name: 'BIG', code: 'BIG', includedOccupancy: 5 });
				const running = track(update(f, roomTypeId, limits(4)));
				await pause();
				expect(running.state.settled).toBe(false);
				return running;
			});
			expect(await lower.outcome).toMatchObject({ code: 'CONFLICT', message: 'Lower the included guests of these rate plans first: BIG (5)' });
			await assertWithinMax(roomTypeId);
		});

		it('makes a plan save wait for a lower maximum in progress, then refuses it', async () => {
			const { f, roomTypeId } = await suite();
			const save = await db.transaction(async (tx) => {
				// What updateRoomType holds while it lowers the maximum.
				await tx.select().from(roomType).where(eq(roomType.id, roomTypeId)).for('no key update');
				await tx.update(roomType).set({ maxOccupancy: 4 }).where(eq(roomType.id, roomTypeId));
				const running = track(savePlan(f, roomTypeId, { code: 'BIG', includedOccupancy: 5 }));
				await pause();
				expect(running.state.settled).toBe(false);
				return running;
			});
			expect(await save.outcome).toMatchObject({ code: 'VALIDATION', message: 'Suite sleeps at most 4' });
			await assertWithinMax(roomTypeId);
		});
	});

	describe('tenant scope and permission', () => {
		it('answers NOT_FOUND for another property\'s room type and leaves it alone', async () => {
			const { roomTypeId } = await suite();
			const other = await makeProperty(db, []);
			const before = await typeRow(roomTypeId);
			for (const input of [limits(5), { description: 'Taken over' }]) {
				expect((await failure(update(other, roomTypeId, input))).code).toBe('NOT_FOUND');
			}
			expect(await typeRow(roomTypeId)).toEqual(before);
			expect(await audits(other, 'setup.updateRoomType')).toEqual([]);
		});

		it.each(['POS', 'FRONT_DESK'] as const)('forbids %s from creating or changing room types', async (role) => {
			const { f, roomTypeId } = await suite();
			const before = await typeRow(roomTypeId);
			const as = { ...ctx(f), actor: { ...f.admin, role } };
			const changing = executeCommand(UpdateRoomType, updateRoomType, { roomTypeId, ...limits(5) }, as);
			expect((await failure(changing)).code).toBe('FORBIDDEN');
			const creating = executeCommand(CreateRoomType, createRoomType, { name: 'Other', baseRateCents: 100 }, as);
			expect((await failure(creating)).code).toBe('FORBIDDEN');
			expect(await typesOf(f)).toEqual([before]);
		});
	});
});
