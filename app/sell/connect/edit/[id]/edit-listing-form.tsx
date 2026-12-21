"use client";

import Link from "next/link";
import { useActionState, useState, type ChangeEvent } from "react";
import { Button } from "@/components/ui/button";
import { CATEGORIES, type Listing } from "@/lib/market";
import { saveListingEdits } from "./actions";
import { PhotoEditor, appendPhotoChanges, type DraftPhoto } from "./photo-editor";

const labelClass = "grid min-w-0 gap-1.5 text-sm font-medium";
const fieldClass = "min-h-11 w-full min-w-0 rounded-lg border border-[#cccfc3] bg-white px-3 py-2 text-base font-normal text-primary";

export function EditListingForm({ listing, photos }: { listing: Listing; photos: string[] | null }) {
  const [gallery, setGallery] = useState<DraftPhoto[]>(() => (photos ?? []).map((url, original) => ({ url, original })));
  const [state, save, pending] = useActionState(async (previous: { error: string }, form: FormData) => {
    try {
      if (photos) await appendPhotoChanges(form, gallery, photos.length);
    } catch {
      return { error: "We couldn’t prepare your photos. Try smaller JPEG, PNG, or WebP files." };
    }
    return saveListingEdits(previous, form);
  }, { error: "" });
  const [draft, setDraft] = useState(() => ({
    updated_at: listing.updated_at,
    title: listing.title,
    price: String(listing.price),
    category: listing.category,
    description: listing.description,
    location: listing.location ?? "",
  }));

  function changeField(event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) {
    const { name, value } = event.currentTarget;
    setDraft((current) => ({ ...current, [name]: value }));
  }

  return (
    <form action={save} aria-busy={pending} className="mt-5 grid gap-4 rounded-2xl border border-border bg-card p-4 sm:p-6">
      <input type="hidden" name="listing" value={listing.id} />
      <input type="hidden" name="updated_at" value={draft.updated_at} />
      <fieldset disabled={pending} className="grid min-w-0 gap-4">
        {photos ? <PhotoEditor photos={gallery} onChange={setGallery} /> : (
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <img src={listing.image_url} alt="Listing cover" className="size-16 rounded-xl object-cover" />
            Photo editing is temporarily unavailable.
          </div>
        )}
        <label className={labelClass}>
          Title
          <input name="title" required maxLength={255} value={draft.title} onChange={changeField} className={fieldClass} />
        </label>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            Price ({listing.currency ?? "USD"})
            <input name="price" type="number" inputMode="decimal" min="0" max="99999999.99" step="0.01" required
              value={draft.price} onChange={changeField} className={fieldClass} />
          </label>
          <label className={labelClass}>
            Category
            <select name="category" required value={draft.category} onChange={changeField} className={fieldClass}>
              {CATEGORIES.map((category) => <option key={category}>{category}</option>)}
            </select>
          </label>
        </div>
        <label className={labelClass}>
          Description
          <textarea name="description" rows={4} required maxLength={5000} value={draft.description}
            onChange={changeField} className={fieldClass} />
        </label>
        <label className={labelClass}>
          <span>Location <span className="font-normal text-muted-foreground">(optional)</span></span>
          <input name="location" maxLength={255} placeholder="City or neighborhood" value={draft.location}
            onChange={changeField} className={fieldClass} />
        </label>
      </fieldset>

      {state.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-medium text-red-800">{state.error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button asChild variant="outline">
          <Link href="/sell/connect">Cancel</Link>
        </Button>
        <Button type="submit" disabled={pending} className="flex-1 sm:flex-none">
          {pending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
