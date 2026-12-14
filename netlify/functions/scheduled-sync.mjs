import { runSync } from "../../lib/sync.mjs";

// Full refresh of the last 62 days, every 6 hours.
export default async () => {
  const result = await runSync(62);
  console.log("sync", JSON.stringify(result));
};

export const config = { schedule: "0 */6 * * *" };
