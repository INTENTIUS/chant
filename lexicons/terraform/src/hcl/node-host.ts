/**
 * The reader's host on Node: `node:fs`, `node:path` and core's lazy-loaded
 * `@cdktn/hcl2json`. The modules beside this one (`./files.ts`, `./parse.ts`,
 * `./descend.ts`, `./instances.ts`, `./edges.ts`, `./roots.ts`) are the Node
 * API of the reader in `./portable/`: each hands this host to the portable
 * function of the same name. The browser entry (`../browser.ts`) hands it the
 * caller's file system and parser instead.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { loadHcl2json } from "@intentius/chant/terraform/hcl2json";
import type { ReaderHost } from "./portable/host";

export const nodeHost: ReaderHost = { fs, path, hcl2json: () => loadHcl2json() };
