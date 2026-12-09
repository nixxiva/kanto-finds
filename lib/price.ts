const wholeDollar = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const cents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatPrice(price: number) {
  if (price === 0) return "Free";
  return (Number.isInteger(price) ? wholeDollar : cents).format(price);
}
