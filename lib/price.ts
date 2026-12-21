import type { ListingCurrency } from "@/lib/market";

function priceFormatters(locale: string, currency: ListingCurrency) {
  return {
    whole: new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }),
    fractional: new Intl.NumberFormat(locale, { style: "currency", currency }),
  };
}

const prices = {
  PHP: priceFormatters("en-PH", "PHP"),
  USD: priceFormatters("en-US", "USD"),
};

export function formatPrice(price: number, currency: ListingCurrency = "USD") {
  if (price === 0) return "Free";
  const { whole, fractional } = prices[currency];
  return (Number.isInteger(price) ? whole : fractional).format(price);
}
