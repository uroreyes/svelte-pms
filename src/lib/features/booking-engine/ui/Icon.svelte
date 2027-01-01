<!-- One-colour line icons for the guest pages. Decorative: the text beside them carries the meaning. -->
<script lang="ts">
	import type { FacilityIcon } from '../facility-icon';

	let { name, class: cls = 'size-6' }: { name: FacilityIcon | 'calendar' | 'guests' | 'check'; class?: string } = $props();

	const PATHS: Record<typeof name, string> = {
		pool: 'M2 7c1.700 0 1.700 1 3.300 1S7 7 8.700 7s1.600 1 3.300 1 1.600-1 3.300-1 1.700 1 3.400 1S20.300 7 22 7M2 12.500c1.700 0 1.700 1 3.300 1s1.700-1 3.400-1 1.600 1 3.300 1 1.600-1 3.300-1 1.700 1 3.400 1 1.600-1 3.300-1M2 18c1.700 0 1.700 1 3.300 1S7 18 8.700 18s1.600 1 3.300 1 1.600-1 3.300-1 1.700 1 3.400 1 1.600-1 3.300-1',
		wifi: 'M2 8.800a15 15 0 0 1 20 0M5 12.900a10 10 0 0 1 14 0M8.500 16.400a5 5 0 0 1 7 0M12 20h.01',
		dining: 'M3 2v7a3 3 0 0 0 6 0V2M6 2v20M20 15V2a5 5 0 0 0-5 5v6a2 2 0 0 0 2 2h3zm0 0v7',
		transport: 'M5 11l1.600-4.500A2 2 0 0 1 8.500 5h7a2 2 0 0 1 1.900 1.500L19 11M4 11h16a1 1 0 0 1 1 1v5H3v-5a1 1 0 0 1 1-1zM5 17v2M19 17v2M7 14h.01M17 14h.01',
		spa: 'M12 20c-5 0-9-3-10-8 3 0 5.500 1 7 3M12 20c5 0 9-3 10-8-3 0-5.500 1-7 3M12 20c-3-3-4-6-4-9 0-3 2-6 4-8 2 2 4 5 4 8 0 3-1 6-4 9z',
		gym: 'M6 6v12M18 6v12M3 9v6M21 9v6M6 12h12',
		climate: 'M12 2v20M3.300 7l17.400 10M20.700 7 3.300 17M9 4l3 2 3-2M9 20l3-2 3 2',
		beach: 'M12 3a9 9 0 0 0-9 9h18a9 9 0 0 0-9-9zM12 3v-1M12 12v8a2 2 0 0 0 4 0',
		bar: 'M8 22h8M12 15v7M17 2l1 7a6 6 0 0 1-12 0l1-7zM6.300 8h11.400',
		service: 'M3 20h18M4 17a8 8 0 0 1 16 0zM12 9V6M10 6h4',
		calendar: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',
		guests: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
		check: 'm5 12.500 4.500 4.500L19 7.500'
	};
</script>

<svg aria-hidden="true" class={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d={PATHS[name]} /></svg>
