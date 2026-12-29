import { setting } from "../../../lib/startup";

/** Whether this is `local` or `hosted`, and nothing else of the server (spec 05, section 1). No CORS. */
export function GET(): Response {
  const mode = setting("RUN_MODE") === "hosted" ? "hosted" : "local";
  return Response.json({ mode }, { headers: { "Cache-Control": "no-store" } });
}
