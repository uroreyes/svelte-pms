<!-- Where the guest is in the booking. Sits on the green page band. -->
<script lang="ts">
	import Icon from './Icon.svelte';

	/** `current` = steps.length when everything is done. */
	let { current }: { current: number } = $props();
	const steps = ['Room', 'Your details', 'Confirmation'];
</script>

<ol class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm sm:gap-x-3" aria-label="Booking steps">
	{#each steps as step, i (step)}
		{@const done = i < current}
		<li class="flex items-center gap-1.5 sm:gap-2 {i === current ? 'font-semibold' : 'text-brand-100'}" aria-current={i === current ? 'step' : undefined}>
			{#if i > 0}<span aria-hidden="true" class="mr-1 hidden h-px w-10 bg-white/40 sm:block"></span>{/if}
			<span aria-hidden="true" class="grid size-6 shrink-0 place-items-center rounded-full border text-xs {done || i === current ? 'border-(--sand) bg-(--sand) text-brand-700' : 'border-white/50'}">
				{#if done}<Icon name="check" class="size-4" />{:else}{i + 1}{/if}
			</span>
			{step}{#if done}<span class="sr-only"> (done)</span>{/if}
		</li>
	{/each}
</ol>
