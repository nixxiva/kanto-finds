"use client";

import { useRef, useState } from "react";

export function ListingPhotoGallery({ urls, title }: { urls: string[]; title: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const activeIndex = Math.min(index, urls.length - 1);
  if (!urls.length) return null;

  function selectPhoto(photoIndex: number) {
    const track = trackRef.current;
    if (!track) return;
    track.scrollTo({ left: photoIndex * track.clientWidth });
  }

  return (
    <div>
      <div
        ref={trackRef}
        onScroll={(event) => {
          const { scrollLeft, clientWidth } = event.currentTarget;
          if (clientWidth) setIndex(Math.round(scrollLeft / clientWidth));
        }}
        className="flex w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
      >
        {urls.map((url, photoIndex) => (
          <div key={url} aria-hidden={photoIndex !== activeIndex} className="w-full shrink-0 snap-start snap-always">
            <img
              src={url}
              alt={urls.length === 1 ? title : `${title}, photo ${photoIndex + 1} of ${urls.length}`}
              draggable={false}
              className="aspect-[4/3] max-h-[620px] w-full bg-[#e6f0e7] object-contain"
            />
          </div>
        ))}
      </div>
      {urls.length > 1 && (
        <div role="group" aria-label="Listing photos" className="flex flex-wrap gap-2 p-3">
          {urls.map((url, photoIndex) => (
            <button key={url} type="button" onClick={() => selectPhoto(photoIndex)}
              aria-label={`View photo ${photoIndex + 1} of ${urls.length}`} aria-pressed={activeIndex === photoIndex}
              className="size-14 overflow-hidden rounded-lg border-2 border-transparent aria-pressed:border-primary focus-visible:outline-2 focus-visible:outline-offset-2">
              <img src={url} alt="" className="size-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
