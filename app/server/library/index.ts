/**
 * The 3.x libraries in `tools/`, which every module of the server reaches through this one. They are JavaScript,
 * so a caller takes what they return as `unknown` and checks it. The Git calls among them are the only programs
 * they start. They become part of the built file `library.mjs`.
 */
export { readPersistedCapacity } from "../../../tools/dashboard/capacity-store.mjs";
export { readObservations } from "../../../tools/dashboard/observations.mjs";
export { isLocalPath, runGitText, safePlanSource } from "../../../tools/dashboard/plan-source.mjs";
export { privateDirectory, readLocalJson } from "../../../tools/dashboard/registry.mjs";
export { buildSliceSnapshot } from "../../../tools/dashboard/slice-browser.mjs";
export { buildDashboardSnapshot } from "../../../tools/dashboard/snapshot.mjs";
