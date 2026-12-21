"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { MessageCircle, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const fieldClass = "min-h-11 w-full rounded-lg border border-[#cccfc3] bg-white px-3 py-2.5 text-base text-[#193f31] placeholder:text-[#5e6a61] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#315646]";

type Submission = { status: "idle" | "sending" | "saved" } | { status: "failed"; error: string };

function MessageSellerForm({ listingId }: { listingId: string }) {
  const [submission, setSubmission] = useState<Submission>({ status: "idle" });
  const isSending = submission.status === "sending";

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSending) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    setSubmission({ status: "sending" });

    try {
      const response = await fetch(`/api/listings/${listingId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buyer_email: fields.get("buyer_email"), message: fields.get("message") }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.id !== "string") {
        throw new Error(typeof result?.error === "string" ? result.error : "We couldn’t save your message. Try again.");
      }

      form.reset();
      setSubmission({ status: "saved" });
    } catch (error) {
      setSubmission({ status: "failed", error: error instanceof Error ? error.message : "We couldn’t save your message. Try again." });
    }
  }

  return (
    <form method="post" onSubmit={sendMessage} aria-busy={isSending}>
      <fieldset disabled={isSending} className="grid min-w-0 gap-4">
        <label className="grid gap-2 text-sm font-semibold">
          Your email
          <input name="buyer_email" type="email" autoComplete="email" required maxLength={255} placeholder="you@example.com" className={fieldClass} />
        </label>
        <label className="grid gap-2 text-sm font-semibold">
          Message
          <textarea name="message" required maxLength={2000} rows={4} placeholder="Hi, is this still available?" className={fieldClass} />
        </label>
        <Button type="submit" disabled={isSending} className="min-h-12 text-base">
          {isSending ? "Saving…" : "Send message"}
        </Button>
      </fieldset>
      <p role="status" className={submission.status === "saved" ? "mt-3 rounded-lg bg-[#e1eee3] p-3 text-sm font-semibold" : "sr-only"}>
        {submission.status === "saved" ? "Message saved" : ""}
      </p>
      {submission.status === "failed" && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm font-medium text-red-800">{submission.error}</p>}
    </form>
  );
}

export function MessageSellerDialog({ listingId, listingTitle }: { listingId: string; listingTitle: string }) {
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <Button type="button" variant="outline" aria-haspopup="dialog" aria-controls="message-seller-dialog"
        className="min-h-12 w-full gap-1.5 border-[#96b6a3] bg-card px-2 lg:px-3"
        onClick={() => dialog.current?.showModal()}>
        <MessageCircle aria-hidden="true" /> Message Seller
      </Button>
      <dialog id="message-seller-dialog" ref={dialog} aria-labelledby="message-seller-title"
        className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-card px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-2xl backdrop:bg-black/45 sm:inset-0 sm:m-auto sm:h-fit sm:w-[32rem] sm:rounded-2xl sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-2">
          <div className="min-w-0 pt-1">
            <h2 id="message-seller-title" className="text-xl font-bold tracking-tight">Message Seller</h2>
            <p className="mt-1 line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{listingTitle}</p>
          </div>
          <Button type="button" variant="ghost" aria-label="Close message form" className="size-11 px-0"
            onClick={() => dialog.current?.close()}>
            <X aria-hidden="true" />
          </Button>
        </div>
        <MessageSellerForm listingId={listingId} />
      </dialog>
    </>
  );
}
