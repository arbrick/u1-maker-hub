import { NextResponse, type NextRequest } from "next/server";
import { queueJob, type QueueAction } from "@/lib/jobs.ts";
import { errorResponse, readJson } from "@/lib/http.ts";

const ACTIONS: QueueAction[] = ["start", "continue", "stop", "skip", "unskip"];

/**
 * Prints the plates of a multi-plate job one after the other.
 * Body `{ action: "start" | "continue" | "stop" | "skip" | "unskip", plate? }`; skip and unskip take the plate.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/jobs/[id]/queue">) {
  const { id } = await ctx.params;
  const b = await readJson<{ action?: string; plate?: number }>(req);
  const action = ACTIONS.find((a) => a === b.action);
  if (!action) return NextResponse.json({ error: "Unknown queue action." }, { status: 400 });
  try {
    return NextResponse.json(await queueJob(id, action, b.plate == null ? undefined : Number(b.plate)));
  } catch (err) {
    return errorResponse(err);
  }
}
