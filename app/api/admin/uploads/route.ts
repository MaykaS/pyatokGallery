import { NextResponse } from "next/server";
import { ensureAdminRequest } from "@/lib/auth";
import { prepareArtworkUpload } from "@/lib/artwork-upload";

export async function POST(request: Request) {
  const authError = await ensureAdminRequest();
  if (authError) return authError;
  try {
    const input = await request.json();
    if (!input || typeof input.size !== "number" || typeof input.type !== "string" ||
      (input.artworkId !== undefined && typeof input.artworkId !== "string")) {
      throw new Error("Invalid image upload request.");
    }
    return NextResponse.json(await prepareArtworkUpload(input));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to start upload." }, { status: 400 });
  }
}
