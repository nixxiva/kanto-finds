export const CATEGORIES = [
  "Vehicles", "Property Rentals", "Apparel", "Classifieds", "Electronics",
  "Entertainment", "Family", "Free Stuff", "Garden & Outdoor", "Hobbies",
  "Home Goods", "Home Improvement", "Home Sales", "Musical Instruments",
  "Office Supplies", "Pet Supplies", "Sporting Goods", "Toys & Games",
  "Furniture", "Books",
] as const;

export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
export const MAX_LISTING_PHOTOS = 3;
export const ACCEPTED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_MESSAGE_LENGTH = 2000;

export type ListingPaymentStatus = "available" | "reserved" | "sold" | "archived";
export type ListingCurrency = "PHP" | "USD";

export type Listing = {
  id: string;
  title: string;
  description: string;
  price: number;
  category: string;
  seller_email: string;
  image_url: string;
  photo_urls?: string[] | null;
  location: string | null;
  created_at: string;
  updated_at: string;
  payment_status?: ListingPaymentStatus;
  currency?: ListingCurrency;
};
