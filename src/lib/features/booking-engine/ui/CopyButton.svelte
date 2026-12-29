<!-- Copies one value to the clipboard. Hidden where the browser has no clipboard (plain http). -->
<script lang="ts">
	import { onMount } from 'svelte';

	let { value, what }: { value: string; what: string } = $props();

	let supported = $state(false);
	let copied = $state(false);
	onMount(() => {
		supported = !!navigator.clipboard;
	});

	async function copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(value);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			supported = false;
		}
	}
</script>

{#if supported}
	<button type="button" class="btn-secondary min-h-11 min-w-20 shrink-0" onclick={copy} aria-label="Copy {what}">
		<span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
	</button>
{/if}
