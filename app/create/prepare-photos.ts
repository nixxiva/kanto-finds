import { MAX_PHOTO_BYTES } from "@/lib/market";

export type SelectedPhoto = { file: File; url: string };

export async function preparePhotos(photos: SelectedPhoto[]): Promise<File[]> {
  const total = photos.reduce((sum, { file }) => sum + file.size, 0);
  if (total <= MAX_PHOTO_BYTES) return photos.map(({ file }) => file);

  const files: File[] = [];
  const budget = Math.floor(MAX_PHOTO_BYTES / photos.length);
  for (const { file, url } of photos) {
    if (file.size <= budget) {
      files.push(file);
      continue;
    }

    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Choose smaller photos to finish this upload.");

    let resized: Blob | null = null;
    for (const longestEdge of [1600, 1200, 800]) {
      const scale = Math.min(1, longestEdge / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resized = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
      if (resized && resized.size <= budget) break;
    }
    if (!resized || resized.size > budget) throw new Error("Choose smaller photos to finish this upload.");
    files.push(new File([resized], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg" }));
  }
  return files;
}
