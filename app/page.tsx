import Link from "next/link";
import { ArrowUpRight, Grid2X2, MapPin, PackageOpen, Plus, Search } from "lucide-react";
import { ListedTime } from "@/components/listed-time";
import { Button } from "@/components/ui/button";
import { CATEGORIES, type Listing } from "@/lib/market";
import { formatPrice } from "@/lib/price";
import { getListings } from "@/lib/server-market";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const categories = ["All", ...CATEGORIES];

function catalogUrl(category: string, keyword = "") {
  const params = new URLSearchParams();
  if (category !== "All") params.set("category", category);
  if (keyword) params.set("q", keyword);
  return params.size ? `/?${params}` : "/";
}

function CategoryLinks({ active, keyword }: { active: string; keyword: string }) {
  return (
    <nav aria-label="Listing categories" className="min-w-0 lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:p-3">
      <h2 className="mb-2 hidden px-3 pt-1 text-sm font-semibold lg:flex lg:items-center lg:gap-2">
        <Grid2X2 className="size-4" aria-hidden="true" /> Categories
      </h2>
      <ul className="flex gap-2 overflow-x-auto p-1 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:p-0">
        {categories.map((name) => (
          <li key={name} className="shrink-0">
            <Link
              href={catalogUrl(name, keyword)}
              aria-current={active === name ? "true" : undefined}
              className={cn(
                "flex min-h-11 items-center rounded-full border px-3.5 text-sm whitespace-nowrap transition-colors lg:min-h-9 lg:rounded-lg lg:px-3",
                active === name
                  ? "border-primary bg-primary font-semibold text-primary-foreground lg:border-transparent lg:bg-muted lg:text-primary"
                  : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground lg:border-transparent",
              )}
            >
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function ListingCard({ listing }: { listing: Listing }) {
  return (
    <li className="min-w-0">
      <Link href={`/item/${listing.id}`} className="group block h-full overflow-hidden rounded-2xl border border-border bg-card transition-shadow hover:shadow-md">
        <div className="aspect-square overflow-hidden bg-muted">
          {/* Storage serves the upload directly, so new project URLs need no image host configuration. */}
          <img src={listing.image_url} alt="" loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-[1.035]" />
        </div>
        <div className="space-y-1 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="font-semibold tabular-nums sm:text-lg">{formatPrice(listing.price, listing.currency)}</p>
            {listing.payment_status === "sold" && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">Sold</span>}
          </div>
          <h3 className="line-clamp-2 text-sm break-words sm:text-base">{listing.title}</h3>
          <ListedTime createdAt={listing.created_at} />
          {listing.location && (
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground sm:text-sm">
              <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{listing.location}</span>
            </p>
          )}
        </div>
      </Link>
    </li>
  );
}

type SearchParams = { category?: string | string[]; q?: string | string[] };

export default async function Home({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { category, q } = await searchParams;
  const active = categories.find((name) => name === category) ?? "All";
  const keyword = typeof q === "string" ? q.trim() : "";
  const term = keyword.toLowerCase();
  const catalog = await getListings(active === "All" ? undefined : active);
  const listings = term ? catalog.filter((item) =>
    item.title.toLowerCase().includes(term) || item.description.toLowerCase().includes(term),
  ) : catalog;

  return (
    <main id="main-content" className="mx-auto max-w-7xl px-4 pt-4 pb-14 sm:px-8 sm:pt-6">
      <h1 className="sr-only">Kanto Finds</h1>
      <p className="mb-4 text-sm text-muted-foreground sm:text-base">Browse items for sale, post a listing, or message a seller.</p>
      <div className="grid min-w-0 gap-6 lg:grid-cols-[228px_minmax(0,1fr)] lg:items-start lg:gap-8">
        <CategoryLinks active={active} keyword={keyword} />
        <section aria-labelledby="catalog-title" className="min-w-0">
          <form action="/" method="get" role="search" className="mb-5 flex min-w-0 gap-2">
            {active !== "All" && <input name="category" type="hidden" value={active} />}
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search listings by title or description</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input key={keyword} name="q" type="search" enterKeyHint="search" defaultValue={keyword}
                placeholder="Search listings" className="min-h-11 w-full rounded-xl border border-border bg-card py-2 pr-3 pl-10 text-base" />
            </label>
            <Button type="submit">Search</Button>
          </form>
          <div className="mb-4 flex min-h-9 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border pb-3">
            <h2 id="catalog-title" className="font-serif text-2xl sm:text-3xl">{active === "All" ? "Latest listings" : active}</h2>
            <div className="flex items-center gap-3 text-sm">
              <p className="text-muted-foreground">{listings.length} {listings.length === 1 ? "listing" : "listings"}</p>
              {keyword && <Link href={catalogUrl(active)} className="inline-flex min-h-11 items-center text-primary underline">Clear search</Link>}
            </div>
          </div>
          {listings.length > 0 ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
              {listings.map((listing) => <ListingCard key={listing.id} listing={listing} />)}
            </ul>
          ) : (
            <div className="grid min-h-64 justify-items-center rounded-2xl border border-border bg-card px-5 py-10 text-center sm:min-h-80 sm:py-14">
              <div className="grid size-14 place-items-center rounded-2xl bg-muted text-primary">
                <PackageOpen className="size-7" aria-hidden="true" />
              </div>
              {keyword ? (
                <>
                  <h3 className="mt-4 font-serif text-2xl">No matching listings</h3>
                  <p className="mt-2 text-sm text-muted-foreground">Try another keyword or category.</p>
                </>
              ) : (
                <>
                  <h3 className="mt-4 font-serif text-2xl">{active === "All" ? "No listings yet" : `No listings in ${active}`}</h3>
                  <p className="mt-2 text-sm text-muted-foreground">{active === "All" ? "Post an item to start the marketplace." : "Try another category or post an item yourself."}</p>
                  <Button asChild variant="outline" className="mt-5">
                    {active === "All" ? <Link href="/create"><Plus aria-hidden="true" />Create listing</Link> : <Link href="/">See all listings <ArrowUpRight aria-hidden="true" /></Link>}
                  </Button>
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
