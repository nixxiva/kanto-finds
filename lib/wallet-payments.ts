export const WALLET_METHODS = ["gcash", "maya"] as const;
export type WalletMethod = (typeof WALLET_METHODS)[number];

export const WALLET_LABELS = { gcash: "GCash", maya: "Maya" } as const;
export const MAX_WALLET_QR_BYTES = 512 * 1024;

export type WalletDetails = { accountNumber: string; qrSrc: string; price: number };

export function isWalletMethod(value: unknown): value is WalletMethod {
  return WALLET_METHODS.some((method) => method === value);
}
