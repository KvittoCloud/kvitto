// Where the package itself lives, so the engine finds its own files (dashboard, default policy, contract
// artifacts) whether it runs from the repo (src/*.ts) or from an npm install (dist/*.js). Both sit one
// level below the package root. User data (data/, policy.yaml) stays relative to the working directory.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
