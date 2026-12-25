import type { GuestAccount } from '$lib/server/auth/guest-session';
import type { Actor } from '$lib/server/cqrs/actor';

declare global {
	namespace App {
		interface Locals {
			actor: Actor | null;
			guestAccount: GuestAccount | null;
		}
		interface Error {
			message: string;
		}
	}
}

export {};
