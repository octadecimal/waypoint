import type { OpenArea } from "../http/index.ts";

/** Phone access and paired devices. Slice 16 fills this area. */
export const openDevices: OpenArea = () => ({ routes: [] });
