<script lang="ts">
	import { MAX_GALLERY_PHOTOS, photoPath, type PhotoRef } from '$lib/shared/domain/photo';
	import { appPath } from '$lib/shared/paths';
	import { createAction } from '$lib/shared/ui/action.svelte';
	import ErrorNote from '$lib/shared/ui/ErrorNote.svelte';
	import { DeletePhoto } from '../delete-photo/contract';
	import { UpdatePhoto } from '../update-photo/contract';
	import { UploadPhoto } from './contract';
	import { toUploadJpeg } from './resize';

	let { slug, roomTypeId, photos }: { slug: string; roomTypeId: string | null; photos: PhotoRef[] } = $props();
	const SETUP = ['app:setup'];
	const upload = createAction(UploadPhoto, { invalidates: SETUP });
	const update = createAction(UpdatePhoto, { invalidates: SETUP });
	const remove = createAction(DeletePhoto, { invalidates: SETUP });
	let uploading = $state(false);
	let status = $state('');
	let fileError = $state('');
	const busy = $derived(uploading || update.pending || remove.pending);

	function reset() {
		status = '';
		fileError = '';
		upload.clear();
		update.clear();
		remove.clear();
	}

	async function pick(e: Event & { currentTarget: HTMLInputElement }) {
		const input = e.currentTarget;
		const files = [...(input.files ?? [])];
		if (!files.length) return;
		reset();
		uploading = true;
		let replayed = 0;
		try {
			for (const [i, file] of files.entries()) {
				status = `Uploading ${i + 1} of ${files.length}…`;
				let imageData: string;
				try {
					imageData = await toUploadJpeg(file);
				} catch {
					fileError = `${file.name} could not be read or made small enough. Use a JPEG, PNG or WebP image.`;
					if (i > 0) fileError += ` The first ${i} of ${files.length} files are already uploaded. Do not pick them again.`;
					break;
				}
				if (!(await upload.run({ roomTypeId, imageData }))) {
					// Picking the whole batch again would upload the finished ones twice.
					if (i > 0) fileError = `The first ${i} of ${files.length} files are already uploaded. Pick only ${file.name} and the files after it.`;
					break;
				}
				// The next run clears the note, so count replays and report them after the loop.
				if (upload.error) {
					replayed++;
					upload.clear();
				}
			}
			if (replayed > 0 && !fileError) fileError = `${replayed} photo(s) had already been saved and were not uploaded again.`;
		} finally {
			status = '';
			uploading = false;
			// Lets the same file be picked again after a failure.
			input.value = '';
		}
	}

	async function saveAlt(e: SubmitEvent & { currentTarget: HTMLFormElement }, photoId: string) {
		e.preventDefault();
		const alt = String(new FormData(e.currentTarget).get('alt') ?? '');
		reset();
		if (await update.run({ photoId, alt })) status = 'Description saved';
	}

	async function move(photoId: string, direction: 'earlier' | 'later') {
		reset();
		await update.run({ photoId, move: direction });
	}

	async function del(photoId: string) {
		if (!confirm('Delete this photo?')) return;
		reset();
		await remove.run({ photoId });
	}
</script>

<div class="space-y-3">
	<label class="block">
		<span class="label">Add photos ({photos.length} of {MAX_GALLERY_PHOTOS})</span>
		<input class="input" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy || photos.length >= MAX_GALLERY_PHOTOS} onchange={pick} />
	</label>
	<p role="status" class="text-xs text-slate-600 empty:hidden">{status}</p>
	{#if fileError}<div role="alert" class="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{fileError}</div>{/if}
	<ErrorNote error={upload.error ?? update.error ?? remove.error} />

	<ul class="space-y-3">
		{#each photos as p, i (p.id)}
			<li class="flex gap-3">
				<img src={appPath(photoPath(slug, p.id))} alt={p.alt || `Photo ${i + 1}`} loading="lazy" class="h-20 w-28 shrink-0 rounded bg-slate-100 object-cover" />
				<div class="min-w-0 flex-1 space-y-1.5">
					<form class="flex gap-2" onsubmit={(e) => saveAlt(e, p.id)}>
						<input class="input min-w-0" name="alt" value={p.alt} maxlength="160" placeholder="Describe the photo" aria-label="Description of photo {i + 1}" />
						<button class="btn-secondary" disabled={busy} aria-label="Save description of photo {i + 1}">Save</button>
					</form>
					<div class="flex flex-wrap gap-x-3 gap-y-1 text-xs">
						<button type="button" class="hover:underline disabled:opacity-40" disabled={busy || i === 0} onclick={() => move(p.id, 'earlier')} aria-label="Move earlier: photo {i + 1}">Move earlier</button>
						<button type="button" class="hover:underline disabled:opacity-40" disabled={busy || i === photos.length - 1} onclick={() => move(p.id, 'later')} aria-label="Move later: photo {i + 1}">Move later</button>
						<button type="button" class="text-rose-700 hover:underline disabled:opacity-40" disabled={busy} onclick={() => del(p.id)} aria-label="Delete photo {i + 1}">Delete</button>
					</div>
				</div>
			</li>
		{/each}
	</ul>
</div>
