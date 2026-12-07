import fs from "node:fs";
import * as nodeModule from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

/** Lets `node --test` import route handlers: resolves "@/", stubs next/server and gives them an empty data folder. */

type Hooks = {
  resolve: (specifier: string, context: unknown, next: (s: string, c: unknown) => unknown) => unknown;
  load: (url: string, context: unknown, next: (u: string, c: unknown) => unknown) => unknown;
};

const NEXT_SERVER = `export async function connection() {}
export class NextResponse extends Response {}`;

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hub-test-"));
const src = path.resolve(import.meta.dirname, "../..");

(nodeModule as unknown as { registerHooks: (hooks: Hooks) => void }).registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/server") return { url: `data:text/javascript,${encodeURIComponent(NEXT_SERVER)}`, shortCircuit: true };
    if (specifier.startsWith("@/")) return next(pathToFileURL(path.join(src, specifier.slice(2))).href, context);
    return next(specifier, context);
  },
  // The app's classes use parameter properties, which type stripping alone cannot run.
  load(url, context, next) {
    if (!url.startsWith("file:") || !url.endsWith(".ts") || url.includes("/node_modules/")) return next(url, context);
    const source = ts.transpileModule(fs.readFileSync(new URL(url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    return { format: "module", source, shortCircuit: true };
  },
});
