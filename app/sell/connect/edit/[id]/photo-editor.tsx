import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Trash2 } from "lucide-react";
import { preparePhotos, type SelectedPhoto } from "@/app/create/prepare-photos";
import { ACCEPTED_PHOTO_TYPES, MAX_LISTING_PHOTOS, MAX_PHOTO_BYTES } from "@/lib/market";

export type DraftPhoto = { url: string; original: number } | SelectedPhoto;

export async function appendPhotoChanges(form: FormData, photos: DraftPhoto[], originalCount: number) {
  const order = photos.map((photo) => "original" in photo ? photo.original : "new");
  if (originalCount === order.length && order.every((value, index) => value === index)) return;
  form.set("photo_order", JSON.stringify(order));
  const added = photos.filter((photo): photo is SelectedPhoto => "file" in photo);
  for (const file of await preparePhotos(added)) form.append("photo", file);
}

const control = "inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg text-sm font-medium hover:bg-muted disabled:opacity-30";

export function PhotoEditor({ photos, onChange }: { photos: DraftPhoto[]; onChange: (photos: DraftPhoto[]) => void }) {
  const [error, setError] = useState("");
  const previews = useRef(new Set<string>());
  const add = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  function update(next: DraftPhoto[]) {
    for (const photo of photos) {
      if (!next.includes(photo) && previews.current.delete(photo.url)) URL.revokeObjectURL(photo.url);
    }
    setError("");
    onChange(next);
  }

  function choose(input: HTMLInputElement, replace?: number) {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!files.length) return;
    const count = replace === undefined ? photos.length + files.length : photos.length;
    if (count > MAX_LISTING_PHOTOS) {
      setError("Choose fewer photos. You can have up to 3 per listing.");
      return;
    }
    if (files.some((file) => !file.size || file.size > MAX_PHOTO_BYTES || !ACCEPTED_PHOTO_TYPES.some((type) => type === file.type))) {
      setError("Choose JPEG, PNG, or WebP photos up to 4 MB each.");
      return;
    }
    const added = files.map((file) => {
      const url = URL.createObjectURL(file);
      previews.current.add(url);
      return { file, url };
    });
    const next = [...photos];
    next.splice(replace ?? photos.length, replace === undefined ? 0 : 1, ...added);
    update(next);
  }

  function move(from: number, to: number) {
    const next = [...photos];
    next.splice(from, 1);
    next.splice(to, 0, photos[from]);
    update(next);
  }

  return (
    <section aria-label="Listing photos" className="min-w-0 border-b border-border pb-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Photos ({photos.length}/{MAX_LISTING_PHOTOS})</h2>
        <input ref={add} hidden type="file" multiple accept={ACCEPTED_PHOTO_TYPES.join(",")} onChange={(event) => choose(event.currentTarget)} />
        <button type="button" disabled={photos.length >= MAX_LISTING_PHOTOS} className={control} onClick={() => add.current?.click()}>
          <ImagePlus size={17} aria-hidden="true" /> Add photos
        </button>
      </div>
      <p className="text-xs text-muted-foreground">Keep at least one photo. JPEG, PNG, or WebP up to 4 MB each.</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-800">{error}</p>}
      <ol className="mt-2 divide-y divide-border">
        {photos.map((photo, i) => (
          <li key={photo.url} className="flex items-center gap-2 py-1 sm:gap-4">
            <img src={photo.url} alt={i === 0 ? "Cover photo" : `Photo ${i + 1}`} className="size-16 shrink-0 rounded-lg bg-muted object-cover sm:size-20" />
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between sm:gap-2">
              <div className="flex w-full items-center justify-between sm:w-auto sm:gap-4">
                {i === 0 ? (
                  <span className="rounded-full bg-muted px-2 py-1 text-xs font-semibold">Cover</span>
                ) : (
                  <button type="button" className={control} aria-label={`Make photo ${i + 1} cover`} onClick={() => move(i, 0)}>Make cover</button>
                )}
                <label className={`${control} relative cursor-pointer underline focus-within:outline-2`}>
                  Replace
                  <input type="file" aria-label={`Replace photo ${i + 1}`} className="absolute inset-0 w-full cursor-pointer opacity-0"
                    accept={ACCEPTED_PHOTO_TYPES.join(",")} onChange={(event) => choose(event.currentTarget, i)} />
                </label>
              </div>
              <div className="flex w-full items-center justify-between sm:w-auto">
                <button type="button" aria-label={`Move photo ${i + 1} up`} className={control} disabled={!i} onClick={() => move(i, i - 1)}>
                  <ArrowUp size={18} aria-hidden="true" />
                </button>
                <button type="button" aria-label={`Move photo ${i + 1} down`} className={control} disabled={i === photos.length - 1} onClick={() => move(i, i + 1)}>
                  <ArrowDown size={18} aria-hidden="true" />
                </button>
                <button type="button" aria-label={`Remove photo ${i + 1}`} className={`${control} text-red-800`}
                  disabled={photos.length === 1} onClick={() => update(photos.filter((item) => item !== photo))}>
                  <Trash2 size={16} aria-hidden="true" /> Remove
                </button>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
