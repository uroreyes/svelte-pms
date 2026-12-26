/**
 * HTTP adapters: the only glue between SvelteKit routes and slice handlers.
 *   GET  → query  (input from query string)
 *   POST → command (input from JSON body)
 */
import { json, type RequestEvent, type RequestHandler } from '@sveltejs/kit';
import type { z } from 'zod';
import type { ApiResult, CommandContract, QueryContract } from '$lib/shared/cqrs/contract';
import { getDb } from '../db';
import { DomainError, toApiError } from './errors';
import {
	executeCommand,
	executeNonTxCommand,
	executePublicCommand,
	executePublicQuery,
	executeQuery,
	type CommandHandler,
	type NonTxCommandHandler,
	type PublicCommandHandler,
	type PublicQueryHandler,
	type QueryHandler
} from './execute';
import { rateLimit } from '../security/rate-limit';

const MAX_BODY_BYTES = 256 * 1024;

export function searchParamsToObject(params: URLSearchParams): Record<string, string | string[]> {
	const out: Record<string, string | string[]> = {};
	for (const key of new Set(params.keys())) {
		const all = params.getAll(key);
		out[key] = all.length > 1 ? all : (all[0] ?? '');
	}
	return out;
}

export async function readJsonBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
	if (!request.headers.get('content-type')?.includes('application/json')) {
		throw new DomainError('VALIDATION', 'Expected application/json body');
	}
	const text = await request.text();
	if (text.length > maxBytes) throw new DomainError('VALIDATION', 'Request body too large');
	try {
		return text ? JSON.parse(text) : {};
	} catch {
		throw new DomainError('VALIDATION', 'Malformed JSON body');
	}
}

async function respond<T>(name: string, run: () => Promise<T>, okStatus = 200): Promise<Response> {
	try {
		const data = await run();
		return json({ ok: true, data } satisfies ApiResult<T>, { status: okStatus, headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		const { status, error } = toApiError(e, name);
		return json({ ok: false, error } satisfies ApiResult<T>, { status, headers: { 'cache-control': 'no-store' } });
	}
}

function guardRate(event: RequestEvent, bucket: string, limit: number, windowMs: number): void {
	if (!rateLimit(`${bucket}:${event.getClientAddress()}`, limit, windowMs)) {
		throw new DomainError('RATE_LIMITED', 'Too many requests — try again shortly');
	}
}

export function staffQuery<C extends QueryContract>(contract: C, handler: QueryHandler<C>): RequestHandler {
	return (event) =>
		respond(contract.name, () =>
			executeQuery(contract, handler, searchParamsToObject(event.url.searchParams), { db: getDb(), actor: event.locals.actor })
		);
}

export function staffCommand<C extends CommandContract>(contract: C, handler: CommandHandler<C>, opts?: { maxBodyBytes: number }): RequestHandler {
	return (event) =>
		respond(contract.name, async () =>
			executeCommand(contract, handler, await readJsonBody(event.request, opts?.maxBodyBytes), {
				db: getDb(),
				actor: event.locals.actor,
				idempotencyKey: event.request.headers.get('idempotency-key') ?? undefined
			})
		);
}

export function staffCommandNoTx<C extends CommandContract>(contract: C, handler: NonTxCommandHandler<C>): RequestHandler {
	return (event) =>
		respond(contract.name, async () =>
			executeNonTxCommand(contract, handler, await readJsonBody(event.request), { db: getDb(), actor: event.locals.actor })
		);
}

interface PublicOptions {
	rate: { limit: number; windowMs: number };
}

export function publicQuery<C extends QueryContract>(contract: C, handler: PublicQueryHandler<C>, opts: PublicOptions): RequestHandler {
	return (event) =>
		respond(contract.name, () => {
			guardRate(event, contract.name, opts.rate.limit, opts.rate.windowMs);
			return executePublicQuery(contract, handler, searchParamsToObject(event.url.searchParams), { db: getDb(), account: event.locals?.guestAccount });
		});
}

/** Public query whose result is served as raw bytes; errors keep the JSON shape. */
export function publicFile<C extends QueryContract<z.ZodType, { contentType: string; bytes: Uint8Array }>>(
	contract: C,
	handler: PublicQueryHandler<C>,
	opts: PublicOptions
): RequestHandler {
	return async (event) => {
		try {
			guardRate(event, contract.name, opts.rate.limit, opts.rate.windowMs);
			const file = await executePublicQuery(contract, handler, searchParamsToObject(event.url.searchParams), { db: getDb() });
			return new Response(new Uint8Array(file.bytes), {
				headers: {
					'content-type': file.contentType,
					'x-content-type-options': 'nosniff',
					'content-security-policy': "default-src 'none'; sandbox",
					'cache-control': 'public, max-age=86400'
				}
			});
		} catch (e) {
			return respond(contract.name, () => Promise.reject(e));
		}
	};
}

export function publicCommand<C extends CommandContract>(contract: C, handler: PublicCommandHandler<C>, opts: PublicOptions): RequestHandler {
	return (event) =>
		respond(
			contract.name,
			async () => {
				guardRate(event, contract.name, opts.rate.limit, opts.rate.windowMs);
				return executePublicCommand(contract, handler, await readJsonBody(event.request), {
					db: getDb(),
					clientKey: event.getClientAddress(),
					account: event.locals?.guestAccount
				});
			},
			201
		);
}

export { respond };
