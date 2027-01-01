<!-- The "*" beside a room rate. Explains the price on hover, tap or keyboard focus. The note lines up with the nearest `relative` parent. -->
<script lang="ts">
	let { text }: { text: string } = $props();

	let open = $state(false);
	let root = $state<HTMLElement>();
	const uid = $props.id();
</script>

<svelte:window onpointerdown={(e) => (open &&= root?.contains(e.target as Node) ?? false)} onkeydown={(e) => e.key === 'Escape' && (open = false)} />

<!-- Mouse only: on touch the tap opens it. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<span bind:this={root} class="inline-block" onpointerenter={(e) => e.pointerType === 'mouse' && (open = true)} onpointerleave={(e) => e.pointerType === 'mouse' && (open = false)}>
	<button type="button" class="-my-1 -mr-1 min-h-8 min-w-6 cursor-help rounded pl-0.5 text-left text-xl leading-none font-bold text-(--bronze)" aria-label="About this price" aria-describedby={uid} onclick={() => (open = true)} onfocus={() => (open = true)} onblur={() => (open = false)}>*</button>
	<span id={uid} role="tooltip" class={['absolute right-0 bottom-full z-10 w-60 rounded bg-brand-700 px-3 py-2 text-left text-sm leading-snug font-normal text-white shadow-lg', !open && 'hidden']}>{text}</span>
</span>
