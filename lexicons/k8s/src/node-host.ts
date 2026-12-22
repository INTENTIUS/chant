/**
 * The member reader's host on Node: `node:fs` and `node:path`. `entries` lists
 * with `withFileTypes`, which does not follow a symbolic link, so a scan of a
 * workspace never walks through one.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { ReaderHost } from "./portable/host";

export const nodeHost: ReaderHost = { fs, path, entries: (dir) => fs.readdirSync(dir, { withFileTypes: true }) };
