<!-- Log in and register side by side; used by the login modal and the account page. -->
<script lang="ts">
	import { tick } from 'svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { appPath } from '$lib/shared/paths';

	let {
		slug,
		mailEnabled,
		titleTag,
		next = null,
		onsuccess
	}: {
		slug: string;
		mailEnabled: boolean;
		/** 'h1' on a page, 'h2' in a dialog. */
		titleTag: 'h1' | 'h2';
		next?: 'checkout' | null;
		/** Stay where we are after signing in; without it the action's redirect is followed. */
		onsuccess?: () => void | Promise<void>;
	} = $props();

	let pending = $state(false);
	let message = $state('');
	let registering = $state(false);
	let loginHeight = $state(0);
	let registerHeight = $state(0);
	let loginEmail = $state<HTMLInputElement>();
	let firstName = $state<HTMLInputElement>();

	async function show(register: boolean) {
		registering = register;
		message = '';
		await tick();
		// preventScroll: the panel is still sliding in.
		(register ? firstName : loginEmail)?.focus({ preventScroll: true });
	}

	const submit: SubmitFunction = () => {
		pending = true;
		message = '';
		return async ({ result }) => {
			if (result.type === 'redirect') {
				if (onsuccess) {
					await invalidateAll();
					await onsuccess();
				} else {
					await applyAction(result);
				}
				return;
			}
			message = result.type === 'failure' ? String(result.data?.message ?? '') : 'Something went wrong. Try again.';
			pending = false;
		};
	};
</script>

<svelte:element this={titleTag} id="login-title" class="text-2xl font-semibold">{registering ? 'Create your account' : 'Welcome back!'}</svelte:element>

<!-- Both forms side by side; the hidden one is inert. They slide, or with reduced motion swap at once and fade in. -->
<div class="-mx-1 mt-4 overflow-clip transition-[height] duration-300 motion-reduce:transition-none" style:height={(registering ? registerHeight : loginHeight) ? `${registering ? registerHeight : loginHeight}px` : 'auto'}>
	<div class="flex items-start transition-transform duration-300 motion-reduce:transition-none {registering ? '-translate-x-full' : ''}">
		<div class="w-full shrink-0 p-1 motion-reduce:transition-opacity motion-reduce:duration-300 {registering ? 'motion-reduce:opacity-0' : ''}" bind:offsetHeight={loginHeight} inert={registering}>
			<form method="POST" action={appPath(`/book/${slug}/account?/login`)} use:enhance={submit} class="space-y-3">
				<input type="hidden" name="next" value={next ?? ''} />
				{#if message && !registering}<p role="alert" class="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{message}</p>{/if}
				<div>
					<label class="label" for="ld-em">Username (your email)</label>
					<input bind:this={loginEmail} class="input" id="ld-em" name="email" type="email" autocomplete="username" required maxlength="254" />
				</div>
				<div>
					<label class="label" for="ld-pw">Password</label>
					<input class="input" id="ld-pw" name="password" type="password" autocomplete="current-password" required maxlength="200" />
				</div>
				<button class="btn-primary min-h-11 w-full" disabled={pending}>{pending ? 'Logging in…' : 'Log in'}</button>
			</form>
			<div class="mt-4 space-y-2 text-center text-sm">
				<p>New here? <button type="button" class="font-semibold text-brand-700 hover:underline active:text-brand-600 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" onclick={() => show(true)}>Register</button></p>
				{#if mailEnabled}<p><a class="text-slate-600 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" href={appPath(`/book/${slug}/account/reset`)}>Forgot password?</a></p>{/if}
			</div>
		</div>

		<div class="w-full shrink-0 p-1 motion-reduce:transition-opacity motion-reduce:duration-300 {!registering ? 'motion-reduce:opacity-0' : ''}" bind:offsetHeight={registerHeight} inert={!registering}>
			<form method="POST" action={appPath(`/book/${slug}/account?/signup`)} use:enhance={submit} class="space-y-3">
				<input type="hidden" name="next" value={next ?? ''} />
				{#if message && registering}<p role="alert" class="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{message}</p>{/if}
				<div class="grid gap-3 sm:grid-cols-2">
					<div>
						<label class="label" for="lr-fn">First name</label>
						<input bind:this={firstName} class="input" id="lr-fn" name="firstName" autocomplete="given-name" required maxlength="60" pattern=".*\S.*" title="Enter a name" />
					</div>
				<div>
					<label class="label" for="lr-ln">Last name</label>
					<input class="input" id="lr-ln" name="lastName" autocomplete="family-name" required maxlength="60" pattern=".*\S.*" title="Enter a name" />
				</div>
				</div>
				<div>
					<label class="label" for="lr-em">Username (your email)</label>
					<input class="input" id="lr-em" name="email" type="email" autocomplete="username" required maxlength="254" />
				</div>
				<div>
					<label class="label" for="lr-pw">Password (at least 8 characters)</label>
					<input class="input" id="lr-pw" name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="200" />
				</div>
				<button class="btn-primary min-h-11 w-full" disabled={pending}>{pending ? 'Creating account…' : 'Create account'}</button>
			</form>
			<p class="mt-4 text-center text-sm">Already have an account? <button type="button" class="font-semibold text-brand-700 hover:underline active:text-brand-600 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" onclick={() => show(false)}>Log in</button></p>
		</div>
	</div>
</div>
