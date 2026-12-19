import type { AreaMigrations } from "../index.ts";

/** When each running attempt reported, so that an unusual silence can be told from a slow rhythm. */
export const activity: AreaMigrations = {
  area: "activity",
  steps: [
    `CREATE TABLE reports (
      project TEXT NOT NULL,
      attempt TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (project, attempt, at)
    ) STRICT, WITHOUT ROWID`,
  ],
};
