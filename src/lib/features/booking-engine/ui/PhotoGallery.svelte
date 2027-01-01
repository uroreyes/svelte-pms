<script lang="ts">
	import { photoPath, type PhotoRef } from '$lib/shared/domain/photo';
	import { appPath } from '$lib/shared/paths';

	let { slug, photos, name, variant }: { slug: string; photos: PhotoRef[]; name: string; variant: 'hotel' | 'room' } = $props();

	/** Room variant: index of the visible photo. */
	let index = $state(0);
	/** Hotel variant: photos after the first four are visible. */
	let all = $state(false);
	const shown = $derived(all ? photos : photos.slice(0, 4));
</script>

{#snippet picture(photo: PhotoRef, i: number, cls: string)}
	<img src={appPath(photoPath(slug, photo.id))} alt={photo.alt || `${name} photo ${i + 1}`} loading="lazy" class="w-full bg-slate-200 object-cover {cls}" />
{/snippet}

{#if photos.length && variant === 'hotel'}
	<div class="space-y-6">
		<div class={['grid gap-3 sm:gap-4', photos.length > 1 && 'grid-cols-2', photos.length === 3 && 'lg:grid-cols-3', photos.length > 3 && 'lg:grid-cols-4']}>
			{#each shown as p, i (p.id)}{@render picture(p, i, `rounded-lg ${photos.length === 1 ? 'aspect-video' : 'aspect-3/2'}`)}{/each}
		</div>
		{#if photos.length > 4}
			<p class="text-center"><button type="button" class="btn-secondary" aria-expanded={all} onclick={() => (all = !all)}>{all ? 'Show fewer photos' : `View all ${photos.length} photos`}</button></p>
		{/if}
	</div>
{:else if photos.length}
	{@const i = index % photos.length}
	<div class={['grid gap-3', photos.length > 1 && 'lg:grid-cols-[minmax(0,1fr)_10rem]']}>
		<div class="relative overflow-hidden rounded-lg">
			<img src={appPath(photoPath(slug, photos[i]!.id))} alt={photos[i]!.alt || `${name} photo ${i + 1}`} fetchpriority="high" class="aspect-3/2 w-full bg-slate-200 object-cover lg:aspect-auto lg:h-[32rem]" />
			{#if photos.length > 1}
				<button type="button" class="absolute top-1/2 left-3 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-xl hover:bg-white" aria-label="Previous photo" onclick={() => (index = (i + photos.length - 1) % photos.length)}>‹</button>
				<button type="button" class="absolute top-1/2 right-3 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-xl hover:bg-white" aria-label="Next photo" onclick={() => (index = (i + 1) % photos.length)}>›</button>
				<span class="absolute right-3 bottom-3 rounded bg-slate-900/75 px-2 py-0.5 text-sm text-white" aria-live="polite">{i + 1} / {photos.length}</span>
			{/if}
		</div>
		{#if photos.length > 1}
			<!-- p-1: room for the outline of the chosen photo inside the scroll area. -->
			<ul class="flex gap-3 overflow-x-auto p-1 lg:max-h-[32rem] lg:flex-col lg:overflow-x-visible lg:overflow-y-auto">
				{#each photos as p, n (p.id)}
					<li class="shrink-0">
						<button type="button" class={['block w-24 overflow-hidden rounded lg:w-full', n === i ? 'ring-2 ring-(--bronze)' : 'opacity-75 hover:opacity-100']} aria-label="Show photo {n + 1}" aria-current={n === i ? 'true' : undefined} onclick={() => (index = n)}>
							<img src={appPath(photoPath(slug, p.id))} alt="" loading="lazy" class="aspect-3/2 w-full bg-slate-200 object-cover" />
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}
