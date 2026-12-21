"use client";

import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ACCEPTED_PHOTO_TYPES, CATEGORIES, MAX_LISTING_PHOTOS, MAX_PHOTO_BYTES, type ListingCurrency } from "@/lib/market";
import { ListingPhotoGallery } from "@/components/listing-photo-gallery";
import { preparePhotos, type SelectedPhoto } from "./prepare-photos";
import { formatPrice } from "@/lib/price";

const fieldClass = "min-h-11 w-full rounded-lg border border-[#cccfc3] bg-white px-3 py-2.5 text-base text-[#193f31] placeholder:text-[#5e6a61] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#315646]";
const labelClass = "grid min-w-0 gap-2 text-sm font-semibold text-[#193f31]";

const emptyDraft = {
  title: "",
  description: "",
  price: "",
  category: "",
  seller_email: "",
  location: "",
};

export function CreateListingForm({ supportsPesos, sandboxUsd }: { supportsPesos: boolean; sandboxUsd: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState(emptyDraft);
  const [currency, setCurrency] = useState<ListingCurrency>(supportsPesos ? "PHP" : "USD");
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const previewUrls = useRef(new Set<string>());
  const [photoError, setPhotoError] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const urls = previewUrls.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  function changeField(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) {
    const { name, value } = event.currentTarget;
    setDraft((current) => ({ ...current, [name]: value }));
  }

  function addPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    if (photos.length + files.length > MAX_LISTING_PHOTOS) {
      setPhotoError("A listing can have up to 3 photos. Choose fewer photos.");
      return;
    }
    if (files.some((file) => !file.size || file.size > MAX_PHOTO_BYTES || !ACCEPTED_PHOTO_TYPES.some((type) => type === file.type))) {
      setPhotoError("Choose JPEG, PNG, or WebP photos up to 4 MB each.");
      return;
    }
    const added = files.map((file) => {
      const url = URL.createObjectURL(file);
      previewUrls.current.add(url);
      return { file, url };
    });
    setPhotos((current) => [...current, ...added]);
    setPhotoError("");
  }

  function removePhoto(url: string) {
    setPhotos((current) => current.filter((photo) => photo.url !== url));
    URL.revokeObjectURL(url);
    previewUrls.current.delete(url);
    setPhotoError("");
  }

  async function createListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!photos.length) {
      setPhotoError("Choose at least one photo.");
      return;
    }

    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);

    try {
      for (const file of await preparePhotos(photos)) form.append("photo", file);
      const response = await fetch("/api/listings", { method: "POST", body: form });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.id !== "string") {
        if (response.status === 413) throw new Error("The upload is too large. Try smaller photos.");
        throw new Error(typeof result?.error === "string" ? result.error : "We couldn’t publish your listing. Try again.");
      }

      router.push(`/item/${result.id}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "We couldn’t publish your listing. Try again.");
      setPending(false);
    }
  }

  return (
    <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] lg:gap-8">
      <form method="post" encType="multipart/form-data" onSubmit={createListing} aria-busy={pending} className="rounded-2xl border border-[#deddd3] bg-white p-4 sm:p-6">
        <fieldset disabled={pending} className="grid min-w-0 gap-5">
          <div className={labelClass}>
            <label htmlFor="listing-photo">Photos ({photos.length}/{MAX_LISTING_PHOTOS})</label>
            <div className="rounded-xl border border-dashed border-[#a1b3a6] bg-[#f2f6f0] px-4 py-4">
              <ImagePlus size={25} aria-hidden="true" className="mb-2 text-[#315646]" />
              <input
                id="listing-photo"
                type="file"
                multiple
                accept={ACCEPTED_PHOTO_TYPES.join(",")}
                required={photos.length === 0}
                disabled={photos.length >= MAX_LISTING_PHOTOS}
                onChange={addPhotos}
                aria-invalid={photoError ? true : undefined}
                aria-describedby="photo-hint photo-error"
                className="min-h-11 w-full rounded text-sm font-normal text-[#315646] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#315646] file:mr-2 file:min-h-10 file:rounded-lg file:border-0 file:bg-[#e6f0e7] file:px-3 file:text-sm file:font-semibold file:text-[#193f31]"
              />
              <p id="photo-hint" className="mt-2 text-xs font-normal text-[#4f6254]">Add up to 3 angles. The first photo is the cover. JPEG, PNG, or WebP up to 4 MB each.</p>
              {photos.length > 0 && (
                <ol className="mt-2 grid gap-1">
                  {photos.map(({ file, url }, index) => (
                    <li key={url} className="flex items-center gap-2">
                      <img src={url} alt="" className="size-10 shrink-0 rounded object-cover" />
                      <span className="min-w-0 flex-1 truncate">{index === 0 ? "Cover" : `Photo ${index + 1}`} · {file.name}</span>
                      <button type="button" onClick={() => removePhoto(url)} aria-label={`Remove photo ${index + 1}`}
                        className="min-h-11 shrink-0 rounded px-2 text-sm underline">Remove</button>
                    </li>
                  ))}
                </ol>
              )}
              <p id="photo-error" aria-live="polite" className="text-sm font-semibold text-red-800">{photoError}</p>
            </div>
          </div>

          <label className={labelClass}>
            Title
            <input name="title" required maxLength={255} value={draft.title} onChange={changeField} placeholder="e.g. Oak bedside table" className={fieldClass} />
          </label>

          {sandboxUsd ? (
            <label className={labelClass}>
              Currency
              <select name="currency" value={currency} onChange={(event) => setCurrency(event.target.value === "USD" ? "USD" : "PHP")} className={fieldClass}>
                <option value="PHP">Philippine peso (PHP)</option>
                <option value="USD">US dollar (USD) for sandbox checkout</option>
              </select>
            </label>
          ) : supportsPesos && <input type="hidden" name="currency" value={currency} />}

          <div className="grid gap-5 sm:grid-cols-2">
            <label className={labelClass}>
              Price ({currency})
              <input name="price" type="number" inputMode="decimal" min="0" max="99999999.99" step="0.01" required value={draft.price} onChange={changeField} placeholder="0.00" className={fieldClass} />
            </label>
            <label className={labelClass}>
              Category
              <select name="category" required value={draft.category} onChange={changeField} className={fieldClass}>
                <option value="" disabled>Select a category</option>
                {CATEGORIES.map((category) => <option key={category}>{category}</option>)}
              </select>
            </label>
          </div>

          <label className={labelClass}>
            Description
            <textarea name="description" rows={4} required maxLength={5000} value={draft.description} onChange={changeField} placeholder="Describe the item and its condition." className={fieldClass} />
          </label>

          <label className={labelClass}>
            Seller email
            <input name="seller_email" type="email" autoComplete="email" required maxLength={255} value={draft.seller_email} onChange={changeField} placeholder="you@example.com" aria-describedby="seller-email-hint" className={fieldClass} />
            <span id="seller-email-hint" className="text-xs font-normal text-[#4f6254]">This email appears on your listing.</span>
          </label>

          <label className={labelClass}>
            <span>Location <span className="font-normal text-[#4f6254]">(optional)</span></span>
            <input name="location" maxLength={255} value={draft.location} onChange={changeField} placeholder="City or neighborhood" className={fieldClass} />
          </label>

          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-medium text-red-800">{error}</p>}
          <Button type="submit" disabled={pending} className="min-h-12 text-base">
            {pending ? "Publishing…" : "Publish listing"}
          </Button>
        </fieldset>
      </form>

      <aside className="min-w-0 rounded-2xl border border-[#deddd3] bg-[#f2f6f0] p-4 sm:p-6 lg:sticky lg:top-24">
        <h2 className="mb-4 text-2xl font-medium text-[#193f31]" style={{ fontFamily: "var(--font-display, Georgia)" }}>Listing preview</h2>
        <div className="overflow-hidden rounded-xl border border-[#deddd3] bg-white">
          {photos.length > 0 ? (
            <ListingPhotoGallery urls={photos.map(({ url }) => url)} title={draft.title || "Listing preview"} />
          ) : (
            <div className="grid aspect-[4/3] place-items-center bg-[#e6f0e7] text-[#315646]">
              <ImagePlus size={32} aria-hidden="true" />
            </div>
          )}
          <div className="grid gap-3 p-4 text-[#193f31] sm:p-5">
            {draft.category && <p className="text-sm font-semibold text-[#4f6254]">{draft.category}</p>}
            <p className="text-lg font-semibold [overflow-wrap:anywhere]">{draft.title || "Your title"}</p>
            <p className="text-lg font-semibold">{draft.price ? formatPrice(Number(draft.price), currency) : "Price"}</p>
            {draft.location && <p className="flex items-center gap-2 text-sm [overflow-wrap:anywhere]"><MapPin size={16} aria-hidden="true" className="shrink-0" />{draft.location}</p>}
            {draft.description && <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{draft.description}</p>}
            {draft.seller_email && <p className="text-sm text-[#4f6254] [overflow-wrap:anywhere]">{draft.seller_email}</p>}
          </div>
        </div>
      </aside>
    </div>
  );
}
