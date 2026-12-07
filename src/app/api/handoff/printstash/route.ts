import { NextResponse } from "next/server";
import { assertSameSite } from "@/lib/csrf.ts";
import { handoffFailure, parseHandoff } from "@/lib/handoff.ts";
import { pushToPrintstash } from "@/lib/printstash.ts";
import { readJson } from "@/lib/http.ts";

/** Saves the 3MF of one MakerWorld print profile to PrintStash. */
export async function POST(req: Request) {
  try {
    assertSameSite(req, { json: true });
    return NextResponse.json({ printstash: await pushToPrintstash(parseHandoff(await readJson(req))) });
  } catch (err) {
    const { status, body } = handoffFailure(err);
    return NextResponse.json(body, { status });
  }
}
