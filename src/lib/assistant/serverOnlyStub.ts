// Lets a test import modules marked `import "server-only"` — that package exists to fail a
// client bundle, and a test is neither. Imported first by tests that load the MCP registry.
import Module from "node:module";
import path from "node:path";

const loader = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = loader._resolveFilename;
loader._resolveFilename = function (request: string, ...rest: unknown[]) {
  if (request === "server-only") return path.resolve(process.cwd(), "node_modules/next/dist/compiled/server-only/empty.js");
  return resolve.call(this, request, ...rest);
};
