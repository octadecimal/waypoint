import type { OpenArea } from "../http/index.ts";

/** Questions, replies, comments and read marks. Slice 12 fills this area. */
export const openInbox: OpenArea = () => ({ routes: [] });
