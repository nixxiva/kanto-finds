import { createListing, MarketInputError } from "@/lib/server-market";

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Submit a listing form with a photo." }, { status: 400 });
  }

  try {
    const id = await createListing(form);
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof MarketInputError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    return Response.json({ error: "Could not save your listing. Please try again." }, { status: 500 });
  }
}
