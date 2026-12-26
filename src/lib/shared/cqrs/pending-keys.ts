import { randomUuid } from '$lib/shared/domain/uuid';

/** Idempotency keys of commands still awaiting an ack. Module-level: survives remounts and in-app navigation. */
const pending = new Map<string, string>();

/** Same command and input reuse one key until its ack arrives; a deliberate repeat after settle() gets a new key. */
export function pendingKey(command: string, input: unknown): { key: string; settle(): void } {
	const id = `${command} ${JSON.stringify(input)}`;
	const key = pending.get(id) ?? randomUuid();
	pending.set(id, key);
	return {
		key,
		// Only the key this call handed out: a late settle must not drop a newer key.
		settle() {
			if (pending.get(id) === key) pending.delete(id);
		}
	};
}
