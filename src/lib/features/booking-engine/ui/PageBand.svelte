<!-- Green title band of the inner guest pages; a hotel photo fades in on the right when there is one. -->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { title, text = '', image = null, back = null, children }: { title: string; text?: string; image?: string | null; back?: { href: string; label: string } | null; children?: Snippet } = $props();
</script>

<header class="relative isolate overflow-hidden bg-brand-600 text-white">
	{#if image}
		<img src={image} alt="" class="absolute inset-y-0 right-0 -z-10 hidden h-full w-3/5 object-cover md:block" />
		<div class="absolute inset-y-0 right-0 -z-10 hidden w-[calc(60%+1px)] bg-linear-to-r from-brand-600 via-brand-600/75 to-brand-600/25 md:block"></div>
	{/if}
	<div class="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10">
		{#if back}<a class="mb-1 inline-flex min-h-11 items-center text-sm text-(--sand) underline-offset-4 hover:underline" href={back.href}>← {back.label}</a>{/if}
		<h1 class="max-w-2xl text-3xl text-balance break-words sm:text-4xl">{title}</h1>
		{#if text}<p class="mt-2 max-w-xl break-words text-brand-100">{text}</p>{/if}
		{@render children?.()}
	</div>
</header>
