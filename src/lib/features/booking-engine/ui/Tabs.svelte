<!-- Section switcher on the guest account pages. Keep the panels mounted and toggle `hidden`, so input survives. -->
<script lang="ts" generics="Id extends string">
	let { label, tabs, active = $bindable() }: { label: string; tabs: readonly { id: Id; label: string }[]; active: Id } = $props();
</script>

<div role="group" aria-label={label} class="flex gap-1 border-b border-slate-200 text-sm">
	{#each tabs as t (t.id)}
		<button type="button" class="-mb-px min-h-11 border-b-2 px-3 {active === t.id ? 'border-brand-600 font-semibold text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'}" aria-pressed={active === t.id} onclick={() => (active = t.id)}>{t.label}</button>
	{/each}
</div>
