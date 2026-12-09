"use client";

import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ACCEPTED_PHOTO_TYPES, CATEGORIES, MAX_PHOTO_BYTES } from "@/lib/market";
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

export function CreateListingForm() {
  const router = useRouter();
  const [draft, setDraft] = useState(emptyDraft);
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    return () => {
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    };
  }, [photoUrl]);

  function changeField(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) {
    const { name, value } = event.currentTarget;
    setDraft((current) => ({ ...current, [name]: value }));
  }

  function changePhoto(event: ChangeEvent<HTMLInputElement>) {
    const photo = event.currentTarget.files?.[0];
    if (!photo) {
      setPhotoError("");
      setPhotoUrl("");
      return;
    }

    if (!ACCEPTED_PHOTO_TYPES.some((type) => type === photo.type) || photo.size > MAX_PHOTO_BYTES) {
      setPhotoError("Choose a JPEG, PNG, or WebP image up to 4 MB.");
      setPhotoUrl("");
      event.currentTarget.value = "";
      return;
    }

    setPhotoError("");
    setPhotoUrl(URL.createObjectURL(photo));
  }

  async function createListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);

    try {
      const response = await fetch("/api/listings", { method: "POST", body: form });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.id !== "string") {
        if (response.status === 413) throw new Error("That photo is too large. Choose one up to 4 MB.");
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
            <label htmlFor="listing-photo">Photo</label>
            <div className="rounded-xl border border-dashed border-[#a1b3a6] bg-[#f2f6f0] px-4 py-4">
              <ImagePlus size={25} aria-hidden="true" className="mb-2 text-[#315646]" />
              <input
                id="listing-photo"
                name="photo"
                type="file"
                accept={ACCEPTED_PHOTO_TYPES.join(",")}
                required
                onChange={changePhoto}
                aria-invalid={photoError ? true : undefined}
                aria-describedby="photo-hint photo-error"
                className="min-h-11 w-full rounded text-sm font-normal text-[#315646] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#315646] file:mr-2 file:min-h-10 file:rounded-lg file:border-0 file:bg-[#e6f0e7] file:px-3 file:text-sm file:font-semibold file:text-[#193f31]"
              />
              <p id="photo-hint" className="mt-2 text-xs font-normal text-[#4f6254]">JPEG, PNG, or WebP up to 4 MB</p>
              <p id="photo-error" aria-live="polite" className="text-sm font-semibold text-red-800">{photoError}</p>
            </div>
          </div>

          <label className={labelClass}>
            Title
            <input name="title" required maxLength={255} value={draft.title} onChange={changeField} placeholder="e.g. Oak bedside table" className={fieldClass} />
          </label>

          <div className="grid gap-5 sm:grid-cols-2">
            <label className={labelClass}>
              Price (USD)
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
          {photoUrl ? (
            <img src={photoUrl} alt="Your chosen listing photo" className="aspect-[4/3] w-full bg-[#e6f0e7] object-contain" />
          ) : (
            <div className="grid aspect-[4/3] place-items-center bg-[#e6f0e7] text-[#315646]">
              <ImagePlus size={32} aria-hidden="true" />
            </div>
          )}
          <div className="grid gap-3 p-4 text-[#193f31] sm:p-5">
            {draft.category && <p className="text-sm font-semibold text-[#4f6254]">{draft.category}</p>}
            <p className="text-2xl font-semibold [overflow-wrap:anywhere]">{draft.title || "Your title"}</p>
            <p className="text-lg font-semibold">{draft.price ? formatPrice(Number(draft.price)) : "Price"}</p>
            {draft.location && <p className="flex items-center gap-2 text-sm [overflow-wrap:anywhere]"><MapPin size={16} aria-hidden="true" className="shrink-0" />{draft.location}</p>}
            {draft.description && <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{draft.description}</p>}
            {draft.seller_email && <p className="text-sm text-[#4f6254] [overflow-wrap:anywhere]">{draft.seller_email}</p>}
          </div>
        </div>
      </aside>
    </div>
  );
}
