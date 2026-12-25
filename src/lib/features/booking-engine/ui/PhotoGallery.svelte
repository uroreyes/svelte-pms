<script lang="ts">
	import { photoPath, type PhotoRef } from '$lib/shared/domain/photo';
	import { appPath } from '$lib/shared/paths';

	let { slug, photos, name, variant }: { slug: string; photos: PhotoRef[]; name: string; variant: 'hotel' | 'room' } = $props();

	/** Room variant: index of the visible photo. */
	let index = $state(0);
	/** Hotel variant: photos after the first five are visible. */
	let all = $state(false);
	const thumbs = $derived(photos.slice(1, 5));

	/** Stretch thumbnails so one to four of them fill the space beside the first photo. */
	function thumbSpan(i: number): string {
		if (thumbs.length === 1) return 'col-span-2 sm:row-span-2';
		if (thumbs.length === 2) return 'sm:col-span-2';
		return thumbs.length === 3 && i === 0 ? 'col-span-2' : '';
	}
</script>

{#snippet picture(photo: PhotoRef, i: number, cls: string)}
	<img src={appPath(photoPath(slug, photo.id))} alt={photo.alt || `${name} photo ${i + 1}`} loading="lazy" class="w-full bg-slate-200 object-cover {cls}" />
{/snippet}

{#if photos.length && variant === 'hotel'}
	<div class="space-y-2">
		<div class="grid grid-cols-2 gap-2 overflow-hidden rounded sm:h-[26rem] sm:grid-cols-4 sm:grid-rows-2">
			{@render picture(photos[0]!, 0, `col-span-2 h-56 sm:row-span-2 sm:h-full ${thumbs.length ? '' : 'sm:col-span-4'}`)}
			{#each thumbs as p, i (p.id)}{@render picture(p, i + 1, `h-28 sm:h-full ${thumbSpan(i)}`)}{/each}
		</div>
		{#if photos.length > 5}
			{#if all}
				<div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
					{#each photos.slice(5) as p, i (p.id)}{@render picture(p, i + 5, 'h-28 rounded-md sm:h-52')}{/each}
				</div>
			{/if}
			<button type="button" class="btn-secondary" aria-expanded={all} onclick={() => (all = !all)}>{all ? 'Show fewer photos' : `Show all ${photos.length} photos`}</button>
		{/if}
	</div>
{:else if photos.length}
	{@const i = index % photos.length}
	<div class="relative overflow-hidden rounded">
		{@render picture(photos[i]!, i, 'aspect-[4/3]')}
		{#if photos.length > 1}
			<button type="button" class="absolute top-1/2 left-2 h-10 w-10 -translate-y-1/2 rounded-full bg-white/90 text-xl hover:bg-white" aria-label="Previous photo: {name}" onclick={() => (index = (i + photos.length - 1) % photos.length)}>‹</button>
			<button type="button" class="absolute top-1/2 right-2 h-10 w-10 -translate-y-1/2 rounded-full bg-white/90 text-xl hover:bg-white" aria-label="Next photo: {name}" onclick={() => (index = (i + 1) % photos.length)}>›</button>
			<span class="absolute right-2 bottom-2 rounded bg-slate-900/75 px-1.5 py-0.5 text-xs text-white" aria-live="polite">{i + 1} / {photos.length}</span>
		{/if}
	</div>
{/if}
