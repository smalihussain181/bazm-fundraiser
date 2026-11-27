import { getStore } from "@netlify/blobs";
import { createHandler } from "../lib/handler.mjs";

// Site-wide store, strongly consistent so every visitor sees the latest tally.
export default createHandler(() => getStore({ name: "bazm-fundraiser", consistency: "strong" }));

export const config = { path: "/api/*" };
