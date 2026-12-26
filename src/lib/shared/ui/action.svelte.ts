/**
 * UI-side command runner: tracks pending/error state, sends the command,
 * then invalidates the read models that depend on it.
 */
import { invalidate, invalidateAll } from '$app/navigation';
import { send } from '$lib/shared/cqrs/client';
import type { ApiError, CommandContract, InputOf, ResultOf } from '$lib/shared/cqrs/contract';
import { pendingKey } from '$lib/shared/cqrs/pending-keys';

const UNCONFIRMED =
	'We could not confirm this was saved. Try again today without changing anything — it will not be recorded twice. If you change it, check the records first.';
const REPLAYED = 'Your earlier attempt had already saved this, so it was not recorded again.';

export function createAction<C extends CommandContract>(contract: C, opts: { invalidates?: string[] } = {}) {
	let pending = $state(false);
	let error = $state<ApiError | null>(null);

	return {
		get pending() {
			return pending;
		},
		get error() {
			return error;
		},
		clear() {
			error = null;
		},
		async run(input: InputOf<C>): Promise<ResultOf<C> | null> {
			pending = true;
			error = null;
			try {
				const retry = contract.idempotent ? pendingKey(contract.name, input) : undefined;
				const result = await send(contract, input, undefined, retry?.key);
				if (!result.ok) {
					const unconfirmed = retry && (result.error.code === 'NETWORK' || result.error.code === 'INTERNAL');
					error = unconfirmed ? { ...result.error, message: UNCONFIRMED } : result.error;
					return null;
				}
				retry?.settle();
				if (opts.invalidates) await Promise.all(opts.invalidates.map((dep) => invalidate(dep)));
				else await invalidateAll();
				if (retry && (result.data as { replayed?: boolean }).replayed) error = { code: 'CONFLICT', message: REPLAYED };
				return result.data;
			} finally {
				pending = false;
			}
		}
	};
}
