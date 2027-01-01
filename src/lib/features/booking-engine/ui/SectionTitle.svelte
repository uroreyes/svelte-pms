<!-- Centred section heading with the hotel ornament under it. -->
<script lang="ts">
	let { id, title }: { id: string; title: string } = $props();
</script>

<div class="text-center">
	<h2 {id} class="text-3xl text-balance outline-none sm:text-4xl" tabindex="-1">{title}</h2>
	<div aria-hidden="true" class="mt-3 flex items-center justify-center gap-3 text-(--bronze)">
		<span class="h-px w-8 bg-current opacity-50"></span>
		<svg class="h-4 w-6" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="1.100" stroke-linejoin="round"><path d="M12 15C9.500 12 9 9 9 7c0-2 1.500-4.500 3-6 1.500 1.500 3 4 3 6 0 2-.5 5-3 8zM12 15c-5 0-9-2-11-7 3-.3 6 .7 8 3M12 15c5 0 9-2 11-7-3-.3-6 .7-8 3" /></svg>
		<span class="h-px w-8 bg-current opacity-50"></span>
	</div>
</div>
