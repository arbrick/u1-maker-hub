import {
  config, deadline, featureDisabled, fetchModel, printstashConfigured, singleFlight, truncate, upstreamError, upstreamJson,
  type Config, type HandoffInput,
} from "./handoff.ts";
import { pushToPrintstash, type PrintstashResult } from "./printstash.ts";
import type { ImportMode } from "./integrations.ts";

export type PancakeResult = { open_url: string; handoff_id: string; printstash?: PrintstashResult };

export function handoffMeta(c: Config, input: HandoffInput, title: string, mode: ImportMode, stored?: PrintstashResult) {
  return {
    version: 1,
    source: {
      app: "makerhub",
      label: truncate(title, 200),
      ...(c.hubPublicUrl ? { url: `${c.hubPublicUrl}/model/${input.designId}` } : {}),
    },
    ref: stored ? { model_id: stored.model_id, file_id: stored.file_id } : { design_id: input.designId, instance_id: input.instanceId },
    import: { mode, printer: c.pancakePrinter, ...(c.pancakeProcess ? { process: c.pancakeProcess } : {}), new_project: true },
    // PancakeSlicer must know its PrintStash destination by this id.
    ...(stored || c.printstashUrl ? { return: { destination: "printstash" } } : {}),
  };
}

/** Creates a PancakeSlicer handoff, saving the 3MF to PrintStash first unless `via` is direct. */
export function openInPancake(input: HandoffInput): Promise<PancakeResult> {
  const c = config();
  if (!c.pancakeUrl) throw featureDisabled("pancake");
  const via = input.via ?? (printstashConfigured(c) ? "printstash" : "direct");
  if (via === "printstash" && !printstashConfigured(c)) throw featureDisabled("printstash");
  const mode = input.importMode ?? c.pancakeImportMode;
  const until = deadline();

  return singleFlight(`pancake:${input.designId}:${input.instanceId}:${via}:${mode}`, async () => {
    const stored = via === "printstash" ? await pushToPrintstash(input, until) : undefined;
    const model = await fetchModel(input, until);
    const form = new FormData();
    form.set("file", new Blob([model.bytes], { type: "application/octet-stream" }), model.filename);
    form.set("meta", JSON.stringify(handoffMeta(c, input, model.title, mode, stored)));
    const record = await upstreamJson("pancake", `${c.pancakeUrl}/api/v1/handoffs`, c.pancakeToken, until, { method: "POST", body: form });
    const { id, open_url } = record;
    if (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id) || typeof open_url !== "string" || !/^https?:\/\/\S+$/.test(open_url)) {
      throw upstreamError("pancake", "rejected");
    }
    return { open_url, handoff_id: id, ...(stored ? { printstash: stored } : {}) };
  });
}
