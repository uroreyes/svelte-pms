import type { CommandHandler } from '$lib/server/cqrs/execute';
import { conflict } from '$lib/server/cqrs/errors';
import { anonymiseGuests, deleteGuestAccounts, lockAccounts, lockErasable, matchGuests } from '$lib/server/domain/guest-erasure';
import type { EraseGuest } from './contract';

/** Order ignored. */
const sameIds = (a: readonly string[], b: readonly string[]): boolean => {
	const sorted = [...b].sort();
	return a.length === b.length && [...a].sort().every((id, i) => id === sorted[i]);
};

/** Irreversible. All or nothing: the input ids are only compared, the write set is the recomputed match. */
export const eraseGuest: CommandHandler<typeof EraseGuest> = async (input, { db, actor }) => {
	const unlocked = await matchGuests(db, actor.propertyId, input.reservationId);
	await lockAccounts(db, actor.propertyId, unlocked.accountIds);

	// Authoritative match, under the account lock. An account that appeared meanwhile is not locked.
	const { guestIds, accountIds } = await matchGuests(db, actor.propertyId, input.reservationId);
	if (!sameIds(guestIds, input.guestIds) || !sameIds(accountIds, input.accountIds) || !sameIds(accountIds, unlocked.accountIds)) {
		throw conflict('The matching records changed since the preview. Review the list and try again.');
	}

	const { blockedGuests, blockedAccounts } = await lockErasable(db, actor.propertyId, { guestIds, accountIds });
	const blockers = [...blockedGuests, ...blockedAccounts];
	if (blockers.some((b) => b.reason === 'LIVE_STAY')) {
		throw conflict('This guest has a current or upcoming stay. Check out or cancel it first.');
	}
	if (blockers.length > 0) throw conflict('This guest has an open folio balance. Settle it first.');

	const { guests } = await anonymiseGuests(db, actor.propertyId, guestIds);
	const accounts = await deleteGuestAccounts(db, actor.propertyId, accountIds);

	return { reservationId: input.reservationId, guests, accounts };
};
