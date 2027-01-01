<script lang="ts">
	import { bannerImagePath, type BannerContent } from '$lib/shared/domain/banner';
	import { appPath } from '$lib/shared/paths';
	import { createAction } from '$lib/shared/ui/action.svelte';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { toUploadJpeg } from '../upload-photo/resize';
	import { UpdateBanner } from './contract';

	let { slug, banner }: { slug: string; banner: BannerContent & { enabled: boolean } } = $props();
	const save = createAction(UpdateBanner, { invalidates: ['app:setup'] });
	// svelte-ignore state_referenced_locally
	let form = $state({ enabled: banner.enabled, headline: banner.headline, body: banner.body, buttonLabel: banner.buttonLabel });
	let files = $state<FileList>();
	let removeImage = $state(false);
	let fileError = $state('');
	let saved = $state(false);
	let fileInput = $state<HTMLInputElement>();

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		saved = false;
		fileError = '';
		let imageData: string | undefined;
		const file = files?.[0];
		if (file) {
			try {
				imageData = await toUploadJpeg(file);
			} catch {
				fileError = `${file.name} could not be read or made small enough. Use a JPEG, PNG or WebP image.`;
				return;
			}
		}
		if (await save.run({ ...form, imageData, removeImage: removeImage && !imageData })) {
			saved = true;
			removeImage = false;
			files = undefined;
			if (fileInput) fileInput.value = '';
		}
	}
</script>

<form onsubmit={submit} class="space-y-3">
	<p class="text-xs text-slate-500">Shown under the hotel name on the public booking page. It does not change any price.</p>
	<label class="flex items-center gap-2 text-sm"><input type="checkbox" class="h-4 w-4" bind:checked={form.enabled} /> Show the banner</label>
	<div><label class="label" for="bn-h">Headline</label><input id="bn-h" class="input" maxlength="80" required={form.enabled} bind:value={form.headline} /></div>
	<div><label class="label" for="bn-b">Text</label><textarea id="bn-b" class="input" rows="2" maxlength="240" bind:value={form.body}></textarea></div>
	<div>
		<label class="label" for="bn-l">Button label</label>
		<input id="bn-l" class="input" maxlength="30" aria-describedby="bn-l-hint" bind:value={form.buttonLabel} />
		<p id="bn-l-hint" class="mt-1 text-xs text-slate-500">The button takes guests to the rooms. Leave empty for no button.</p>
	</div>
	<div>
		<label class="label" for="bn-i">{banner.imageId ? 'Replace photo' : 'Photo (optional)'}</label>
		<input id="bn-i" class="input" type="file" accept="image/jpeg,image/png,image/webp" bind:files bind:this={fileInput} />
	</div>
	{#if banner.imageId}
		<img src={appPath(bannerImagePath(slug, banner.imageId))} alt="Current banner" class="h-32 rounded bg-slate-100 object-cover" />
		<label class="flex items-center gap-2 text-sm"><input type="checkbox" class="h-4 w-4" bind:checked={removeImage} /> Remove this photo</label>
	{/if}
	{#if fileError}<p role="alert" class="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{fileError}</p>{/if}
	<ErrorNote error={save.error} />
	<div class="flex items-center gap-3">
		<button class="btn-primary" disabled={save.pending}>Save banner</button>
		{#if saved && !save.error}<span role="status" class="text-xs text-emerald-700">Saved</span>{/if}
	</div>
</form>
