import { createHash } from "node:crypto";
import {
  config, deadline, featureDisabled, fetchModel, printstashConfigured, singleFlight, truncate, upstreamError, upstreamJson,
  type Config, type HandoffInput, type Model,
} from "./handoff.ts";

export type PrintstashResult = { job_id: string; model_id: number; file_id: number; model_url: string };

const POLL_MS = 1000;

export function submissionId(designId: number, instanceId: number, bytes: Uint8Array) {
  const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
  return sha(["hub-model", designId, instanceId, sha(bytes)].join("\n"));
}

async function ingest(c: Config, input: HandoffInput, model: Model, until: number): Promise<PrintstashResult> {
  const form = new FormData();
  form.set("file", new Blob([model.bytes], { type: "application/octet-stream" }), model.filename);
  form.set("model_name", truncate(model.title, 200));
  form.set("tags", `mw-design-${input.designId}`);
  form.set("collection", c.printstashCollection);
  form.set("submission_id", submissionId(input.designId, input.instanceId, model.bytes));
  const api = `${c.printstashUrl}/api/v1`;
  const accepted = await upstreamJson("printstash", `${api}/ingest/model`, c.printstashToken, until, { method: "POST", body: form });
  const jobId = accepted.job_id;
  if (typeof jobId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(jobId)) throw upstreamError("printstash", "rejected");

  for (;;) {
    const job = await upstreamJson("printstash", `${api}/jobs/${jobId}`, c.printstashToken, until);
    if (job.state === "failed" || job.state === "cancelled") throw upstreamError("printstash", "ingest_failed", undefined, job.error);
    if (job.state === "completed") {
      const { model_id, file_id } = job;
      if (!Number.isInteger(model_id) || !Number.isInteger(file_id)) throw upstreamError("printstash", "rejected");
      return {
        job_id: jobId,
        model_id: model_id as number,
        file_id: file_id as number,
        model_url: `${c.printstashPublicUrl}/models/${model_id}`,
      };
    }
    if (Date.now() + POLL_MS >= until) throw upstreamError("printstash", "timeout");
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** Downloads the 3MF and waits until PrintStash has imported it. */
export function pushToPrintstash(input: HandoffInput, until = deadline()): Promise<PrintstashResult> {
  const c = config();
  if (!printstashConfigured(c)) throw featureDisabled("printstash");
  return singleFlight(`printstash:${input.designId}:${input.instanceId}`, async () => ingest(c, input, await fetchModel(input, until), until));
}
