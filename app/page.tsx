import Image from "next/image";
import Link from "next/link";
import {
  ArrowUpRight, BookOpen, BriefcaseBusiness, CarFront, Drill, Ellipsis, Gamepad2, Gift,
  Grid2X2, Guitar, House, KeyRound, Laptop, MapPin, PackageOpen, Palette,
  PawPrint, Plus, Search, Shirt, Sofa, Sprout, Tag, Tickets, Trophy, Users,
  type LucideIcon,
} from "lucide-react";
import { ListedTime } from "@/components/listed-time";
import { CatalogScroll, ListingLink } from "@/components/catalog-navigation";
import { Button } from "@/components/ui/button";
import { CATEGORIES, type Listing } from "@/lib/market";
import { formatPrice } from "@/lib/price";
import { getListings } from "@/lib/server-market";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const categories = ["All", ...CATEGORIES] as const;
type CatalogCategory = (typeof categories)[number];
const shortcutCategories: ReadonlySet<CatalogCategory> = new Set([
  "Vehicles", "Property Rentals", "Apparel", "Classifieds", "Electronics",
  "Entertainment", "Family", "Free Stuff", "Home Goods",
]);

const categoryIcons: Record<CatalogCategory, LucideIcon> = {
  All: Grid2X2,
  Vehicles: CarFront,
  "Property Rentals": KeyRound,
  Apparel: Shirt,
  Classifieds: Tag,
  Electronics: Laptop,
  Entertainment: Tickets,
  Family: Users,
  "Free Stuff": Gift,
  "Garden & Outdoor": Sprout,
  Hobbies: Palette,
  "Home Goods": PackageOpen,
  "Home Improvement": Drill,
  "Home Sales": House,
  "Musical Instruments": Guitar,
  "Office Supplies": BriefcaseBusiness,
  "Pet Supplies": PawPrint,
  "Sporting Goods": Trophy,
  "Toys & Games": Gamepad2,
  Furniture: Sofa,
  Books: BookOpen,
};

function catalogUrl(category: string, keyword = "") {
  const params = new URLSearchParams();
  if (category !== "All") params.set("category", category);
  if (keyword) params.set("q", keyword);
  return params.size ? `/?${params}` : "/";
}

type CategoryNavProps = { active: CatalogCategory; keyword: string };

function CategoryShortcuts({ active, keyword }: CategoryNavProps) {
  return (
    <nav aria-label="Browse by category" className="min-w-0">
      <ul className="-mx-1 mt-2 flex gap-2 overflow-x-auto p-1 [scrollbar-width:none] sm:mt-3 lg:grid lg:grid-cols-10 lg:gap-1.5">
        {categories.map((name) => {
          const Icon = categoryIcons[name];

          return (
            <li key={name} className={cn("shrink-0 lg:min-w-0", !shortcutCategories.has(name) && "lg:hidden")}>
              <Link
                href={catalogUrl(name, keyword)}
                aria-current={active === name ? "true" : undefined}
                className={cn(
                  "flex h-full min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-center text-xs font-semibold whitespace-nowrap transition-colors lg:min-h-14 lg:flex-col lg:px-1 lg:whitespace-normal",
                  active === name ? "border-[#bdd4ba] bg-[#d9e8d5]" : "border-border bg-card hover:bg-muted",
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0 text-primary lg:size-[18px]" />
                {name}
              </Link>
            </li>
          );
        })}
        <li className="hidden lg:block">
          <a
            href="#listing-categories"
            aria-label="More categories"
            className="flex min-h-14 flex-col items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-1 py-1.5 text-center text-xs font-semibold transition-colors hover:bg-muted"
          >
            <Ellipsis aria-hidden="true" className="size-[18px] text-primary" />
            More
          </a>
        </li>
      </ul>
    </nav>
  );
}

function CategoryLinks({ active, keyword }: CategoryNavProps) {
  return (
    <nav
      id="listing-categories"
      aria-labelledby="catalog-categories"
      tabIndex={-1}
      className="hidden min-w-0 scroll-mt-4 rounded-2xl border border-border bg-card p-2.5 lg:block"
    >
      <h2 id="catalog-categories" className="mb-2 px-2 pt-1 text-sm font-semibold">Categories</h2>
      <ul className="grid gap-0.5">
        {categories.map((name) => {
          const Icon = categoryIcons[name];

          return (
            <li key={name} className="shrink-0">
              <Link
                href={catalogUrl(name, keyword)}
                aria-current={active === name ? "true" : undefined}
                className={cn(
                  "flex min-h-8 items-center gap-2.5 rounded-lg px-2 text-[0.8125rem] whitespace-nowrap transition-colors",
                  active === name
                    ? "bg-[#e0edde] font-semibold text-primary"
                    : "hover:bg-muted",
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0 text-primary" />
                {name === "All" ? "All items" : name}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function ListingCard({ listing }: { listing: Listing }) {
  return (
    <li className="min-w-0">
      <ListingLink listingId={listing.id}>
        <div className="aspect-square overflow-hidden bg-muted">
          {/* Storage serves the upload directly, so new project URLs need no image host configuration. */}
          <img src={listing.image_url} alt="" loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-[1.035]" />
        </div>
        <div className="space-y-0.5 px-2.5 py-2 sm:p-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="font-semibold tabular-nums sm:text-lg">{formatPrice(listing.price, listing.currency)}</p>
            {(listing.payment_status === "reserved" || listing.payment_status === "sold") && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">
                {listing.payment_status === "reserved" ? "Reserved" : "Sold"}
              </span>
            )}
          </div>
          <h3 className="line-clamp-2 text-sm break-words">{listing.title}</h3>
          <ListedTime createdAt={listing.created_at} />
          {listing.location && (
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground sm:text-sm">
              <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{listing.location}</span>
            </p>
          )}
        </div>
      </ListingLink>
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
    <main id="main-content" className="mx-auto max-w-7xl px-3.5 pt-3 pb-14 sm:px-5 sm:pt-6">
      <CatalogScroll />
      <section
        aria-labelledby="marketplace-title"
        className="mb-4 rounded-2xl border border-[#ccdfc8] bg-[linear-gradient(112deg,#edf3e7_0%,#d8ead7_100%)] p-3 sm:mb-5 sm:rounded-[1.375rem] sm:px-7 sm:pt-5 sm:pb-4"
      >
        <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-center gap-x-2 gap-y-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,34%)] sm:gap-x-5 sm:gap-y-2">
          <div className="min-w-0 sm:self-end">
            <h1 id="marketplace-title" className="font-serif text-[1.625rem] leading-[1.04] tracking-tight text-primary sm:text-4xl lg:text-[2.875rem]">
              Buy and sell preloved finds
            </h1>
            <p className="mt-1.5 max-w-xs text-xs leading-snug text-foreground sm:mt-3 sm:max-w-lg sm:text-base">
              Find items and message sellers directly.
            </p>
          </div>
          <div aria-hidden="true" className="pointer-events-none relative aspect-[1.62] w-full max-w-[18.25rem] justify-self-end sm:row-span-2">
            <Image
              src="/kanto-storefront.webp"
              alt=""
              fill
              sizes="(min-width: 1000px) 292px, (min-width: 640px) 34vw, 42vw"
              className="object-contain"
            />
          </div>
          <form
            action="/"
            method="get"
            role="search"
            className="col-span-2 flex min-w-0 max-w-[35rem] items-center gap-1 rounded-xl border border-border bg-card p-1 focus-within:border-primary/50 sm:col-span-1 sm:self-start sm:shadow-sm"
          >
            {active !== "All" && <input name="category" type="hidden" value={active} />}
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search listings by title or description</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground sm:left-3" />
              <input key={keyword} name="q" type="search" enterKeyHint="search" defaultValue={keyword}
                placeholder="Search listings" className="min-h-11 w-full rounded-lg bg-transparent pr-1 pl-7 text-base focus-visible:outline-offset-0 sm:pr-2 sm:pl-10" />
            </label>
            <Button type="submit" className="px-3 text-xs sm:min-w-24 sm:text-sm">Search</Button>
          </form>
        </div>
        <CategoryShortcuts active={active} keyword={keyword} />
      </section>
      <div className="grid min-w-0 gap-3 sm:gap-4 lg:grid-cols-[205px_minmax(0,1fr)] lg:items-start lg:gap-[1.375rem]">
        <CategoryLinks active={active} keyword={keyword} />
        <section aria-labelledby="catalog-title" className="min-w-0">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border pb-1.5 sm:mb-2.5 sm:pb-2">
            <h2 id="catalog-title" className="text-xl font-bold tracking-tight sm:text-2xl">{active === "All" ? "Latest listings" : active}</h2>
            <div className="flex items-center gap-3 text-sm">
              <p className="text-muted-foreground">{listings.length} {listings.length === 1 ? "listing" : "listings"}</p>
              {keyword && <Link href={catalogUrl(active)} className="inline-flex min-h-11 items-center text-primary underline">Clear search</Link>}
            </div>
          </div>
          {listings.length > 0 ? (
            <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 xl:grid-cols-4">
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
