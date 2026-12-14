import { createHash, timingSafeEqual } from "node:crypto";

const digest = (s) => createHash("sha256").update(String(s)).digest();

// Every API route needs the dashboard password in the x-dashboard-password header.
export function authorized(req) {
  const expected = process.env.DASHBOARD_PASSWORD;
  if (!expected) return false;
  const given = req.headers.get("x-dashboard-password") || "";
  return timingSafeEqual(digest(given), digest(expected));
}

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export const unauthorized = () => json({ error: "Wrong or missing password" }, 401);
