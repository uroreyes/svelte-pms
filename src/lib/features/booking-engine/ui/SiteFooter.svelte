<!-- Guest pages footer: copyright, social links and a back-to-top button. -->
<script lang="ts">
	let { name }: { name: string } = $props();
	let scrollY = $state(0);

	// shortcut: sample links to the platforms' home pages; use the hotel's own profiles before launch (make them editable in Setup).
	const socials = [
		{ label: 'Facebook', href: 'https://www.facebook.com/', d: 'M14 8h3V4h-3c-2.8 0-5 2.2-5 5v2H6v4h3v7h4v-7h3l1-4h-4V9c0-.6.4-1 1-1z' },
		{ label: 'YouTube', href: 'https://www.youtube.com/', d: 'M23 7.5a3 3 0 0 0-2.1-2.1C19 5 12 5 12 5s-7 0-8.9.4A3 3 0 0 0 1 7.5 31 31 0 0 0 .7 12 31 31 0 0 0 1 16.5a3 3 0 0 0 2.1 2.1C5 19 12 19 12 19s7 0 8.9-.4a3 3 0 0 0 2.1-2.1 31 31 0 0 0 .3-4.5 31 31 0 0 0-.3-4.5zM9.8 15.3V8.7l5.7 3.3z' },
		{ label: 'Instagram', href: 'https://www.instagram.com/', d: 'M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3zm5 3a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm5.3-3.6a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6z' },
		{ label: 'X', href: 'https://x.com/', d: 'M3 3h5.2l4.3 6 5.200-6H20l-6.4 7.400L21 21h-5.200l-4.600-6.500L5.600 21H3.300l6.800-7.800zm3.200 1.700 10.600 14.600h1.500L7.700 4.700z' },
		{ label: 'TikTok', href: 'https://www.tiktok.com/', d: 'M14 2h3.3c.3 2.6 1.9 4.3 4.7 4.600v3.400c-1.800 0-3.300-.5-4.600-1.500v7a6.500 6.500 0 1 1-6.500-6.500l1 .1v3.500a3.100 3.100 0 1 0 2.100 2.900z' }
	];

	const toTop = () => window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
</script>

<svelte:window bind:scrollY />

<footer class="mt-auto border-t border-slate-200 bg-white">
	<div class="mx-auto flex max-w-5xl flex-col items-center justify-between gap-2 px-4 py-5 sm:flex-row sm:px-8">
		<p class="text-sm text-slate-600">© {new Date().getFullYear()} {name}. All rights reserved.</p>
		<ul class="flex">
			{#each socials as s (s.label)}
				<li>
					<a class="flex size-11 items-center justify-center text-slate-900 hover:text-brand-600" href={s.href} target="_blank" rel="noopener noreferrer" aria-label="{s.label} (opens in a new tab)">
						<svg aria-hidden="true" class="size-5" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d={s.d} /></svg>
					</a>
				</li>
			{/each}
		</ul>
	</div>
</footer>

{#if scrollY > 300}
	<button type="button" class="fixed right-4 bottom-[calc(var(--bottom-bar,0px)+1rem)] z-10 flex size-12 items-center justify-center rounded-full bg-white shadow-lg hover:text-brand-600" aria-label="Back to top" onclick={toTop}>
		<svg aria-hidden="true" class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h14M12 21V8m-6 6 6-6 6 6" /></svg>
	</button>
{/if}
