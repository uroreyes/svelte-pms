/**
 * Retry guard for commands flagged `idempotent`. The key is claimed in the command's own
 * transaction: a failed command stores nothing, a concurrent twin waits for the winner.
 */
import { createHash } from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { idempotencyKey } from '../db/schema';
import type { Actor } from './actor';
import { conflict } from './errors';

export async function claimIdempotencyKey(
	tx: Tx,
	args: { actor: Actor; key: string; command: string; input: unknown }
): Promise<{ replay: object } | { save: (result: unknown) => Promise<void> }> {
	const owner = and(eq(idempotencyKey.propertyId, args.actor.propertyId), eq(idempotencyKey.actorUserId, args.actor.userId));
	const mine = and(owner, eq(idempotencyKey.key, args.key));
	const requestHash = createHash('sha256').update(JSON.stringify([args.command, args.input])).digest('hex');

	await tx.delete(idempotencyKey).where(and(owner, lt(idempotencyKey.createdAt, sql`now() - interval '24 hours'`)));
	const [claimed] = await tx
		.insert(idempotencyKey)
		.values({ propertyId: args.actor.propertyId, actorUserId: args.actor.userId, key: args.key, requestHash })
		.onConflictDoNothing()
		.returning({ key: idempotencyKey.key });
	if (claimed) {
		return {
			save: async (result) => {
				await tx.update(idempotencyKey).set({ result }).where(mine);
			}
		};
	}

	const [row] = await tx.select({ requestHash: idempotencyKey.requestHash, result: idempotencyKey.result }).from(idempotencyKey).where(mine);
	if (row?.requestHash !== requestHash) {
		throw conflict('This request was already used for a different action. Reload the page and check the records before trying again.');
	}
	return { replay: { ...(row.result as object), replayed: true } };
}
