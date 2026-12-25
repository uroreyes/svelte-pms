<script lang="ts">
	import { page } from '$app/state';
	import { can } from '$lib/shared/domain/permissions';
	import { appPath, routePath } from '$lib/shared/paths';
	let { data, children } = $props();
	const current = $derived(routePath(page.url.pathname));
	const tabs = $derived([
		...(can(data.actor.permissions, 'reports.view') ? [{ href: '/reports', label: 'Cashier report' }] : []),
		...(can(data.actor.permissions, 'audit.view') ? [{ href: '/reports/audit', label: 'Audit log' }] : [])
	]);
</script>

{#if tabs.length > 1}
	<nav class="mb-4 flex flex-wrap gap-1 border-b border-slate-200 text-sm" aria-label="Report sections">
		{#each tabs as t (t.href)}
			<a
				href={appPath(t.href)}
				class="-mb-px border-b-2 px-3 py-2 whitespace-nowrap {current === t.href ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'}"
				aria-current={current === t.href ? 'page' : undefined}>{t.label}</a
			>
		{/each}
	</nav>
{/if}
{@render children()}
