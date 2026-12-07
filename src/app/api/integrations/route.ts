import { connection, NextResponse } from "next/server";
import { integrationsState } from "@/lib/integrations.ts";
import { readSettings } from "@/lib/store.ts";
import { errorResponse } from "@/lib/http.ts";

/** Which integrations and features are on, for the UI to decide which buttons to show. */
export async function GET() {
  await connection();
  try {
    return NextResponse.json(integrationsState(readSettings()));
  } catch (err) {
    return errorResponse(err);
  }
}
