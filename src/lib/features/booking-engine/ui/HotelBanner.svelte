<!-- The banner staff edit in Setup. With a photo: words on green, the photo fading in from the right. Without: a slim strip. -->
<script lang="ts">
	import { bannerImagePath, type BannerContent } from '$lib/shared/domain/banner';
	import { appPath } from '$lib/shared/paths';

	let { slug, banner }: { slug: string; banner: BannerContent } = $props();
	const image = $derived(banner.imageId ? appPath(bannerImagePath(slug, banner.imageId)) : null);
</script>

<aside aria-labelledby="banner-title" class="relative isolate overflow-hidden bg-brand-600 text-white">
	{#if image}
		<img src={image} alt="" class="h-48 w-full object-cover md:absolute md:inset-y-0 md:right-0 md:-z-10 md:h-full md:w-3/5" />
		<div class="absolute inset-y-0 right-0 -z-10 hidden w-[calc(60%+1px)] bg-linear-to-r from-brand-600 via-brand-600/40 to-transparent md:block"></div>
	{/if}
	<div class={['mx-auto max-w-6xl px-4 sm:px-8', image ? 'py-8 md:py-14' : 'flex flex-wrap items-center justify-between gap-x-8 gap-y-4 py-7']}>
		<div class={['min-w-0 space-y-2 break-words', image && 'md:max-w-[38%]']}>
			<h2 id="banner-title" class="text-2xl leading-tight text-balance sm:text-3xl">{banner.headline}</h2>
			{#if banner.body}<p class="max-w-prose text-brand-100">{banner.body}</p>{/if}
		</div>
		{#if banner.buttonLabel}<a class={['btn-sand shrink-0', image && 'mt-5']} href="#rooms">{banner.buttonLabel}</a>{/if}
	</div>
</aside>
