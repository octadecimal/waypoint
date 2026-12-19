import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { z } from "zod";

import { privateDirectory, readLocalJson } from "../library/index.ts";

export interface Registration {
  id: string;
  name: string;
  /** Null when the record of the registration cannot be used. */
  path: string | null;
}

const registrationSchema = z.object({ version: z.literal(1), id: z.string(), path: z.string(), name: z.string() });

export function storeFolder(home: string): string {
  return join(home, ".upshot-dashboard");
}

/** Every registered project. Unlike the 3.x reader, one damaged record does not hide the others. */
export function readRegistrations(home: string): Registration[] {
  const store = storeFolder(home);
  const folder = join(store, "projects");
  if (privateDirectory(store) === null || privateDirectory(folder) === null) return [];
  return readdirSync(folder).filter((name) => /^[0-9a-f]{64}\.json$/.test(name)).sort().map((file) => {
    const id = file.slice(0, -".json".length);
    try {
      const { path, name, ...record } = registrationSchema.parse(readLocalJson(join(folder, file)));
      const own = record.id === id && resolve(path) === path && createHash("sha256").update(path).digest("hex") === id;
      if (own) return { id, name, path };
    } catch {
      // The same answer as for a record that belongs to another project.
    }
    return { id, name: "Unreadable project", path: null };
  });
}
