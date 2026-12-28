import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_SERVER } from "next/constants";

import { checkEnvironment } from "./lib/startup";

export default function config(phase: string): NextConfig {
  // Servers only: `next build` must work without secrets.
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_SERVER) {
    checkEnvironment(process.env);
  }
  // Do not let `next dev` write an AGENTS.md into the repo.
  return {
    agentRules: false,
    experimental: { agentUpgrade: false },
    // `next dev` writes whole addresses, and the one that GitHub calls has the code of the login.
    logging: { incomingRequests: { ignore: [/^\/api\/auth\//] } },
    headers: async () => [
      {
        source: "/:path*",
        // The rest of the policy comes with the pages of issue #26 (spec 11, section 4).
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }],
      },
    ],
  };
}
