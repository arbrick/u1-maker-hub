import { NextResponse } from "next/server";
import { assertSameSite } from "@/lib/csrf.ts";
import { handoffFailure, parseHandoff } from "@/lib/handoff.ts";
import { openInPancake } from "@/lib/pancake.ts";
import { readJson } from "@/lib/http.ts";

/** Hands the 3MF of one MakerWorld print profile to PancakeSlicer; the browser then opens `open_url`. */
export async function POST(req: Request) {
  try {
    assertSameSite(req, { json: true });
    return NextResponse.json(await openInPancake(parseHandoff(await readJson(req))));
  } catch (err) {
    const { status, body } = handoffFailure(err);
    return NextResponse.json(body, { status });
  }
}
