import { NextResponse, type NextRequest } from "next/server";
import { BUYER_CHECKOUT_COOKIE, BUYER_CHECKOUT_TOKEN_PATTERN } from "@/lib/checkout-session";

export function middleware(request: NextRequest) {
  const response = NextResponse.next();
  const token = request.cookies.get(BUYER_CHECKOUT_COOKIE)?.value;
  if (request.method === "GET" && (!token || !BUYER_CHECKOUT_TOKEN_PATTERN.test(token))) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const buyerToken = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    response.cookies.set(BUYER_CHECKOUT_COOKIE, buyerToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 7 * 24 * 60 * 60,
    });
  }
  return response;
}

export const config = { matcher: "/item/:id" };
