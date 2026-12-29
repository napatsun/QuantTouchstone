import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_SERVER } from "next/constants";

import { readHashes } from "./lib/csp";
import { publicFiles } from "./lib/public-files";
import { checkEnvironment } from "./lib/startup";

const withMessages = createNextIntlPlugin("./i18n/request.ts");

export default function config(phase: string): NextConfig {
  // Servers only: `next build` must work without secrets.
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_SERVER) {
    checkEnvironment(process.env);
  }
  if (phase === PHASE_PRODUCTION_SERVER) {
    readHashes();
  }
  // Do not let `next dev` write an AGENTS.md into the repo.
  return withMessages({
    agentRules: false,
    env: { PUBLIC_FILES: JSON.stringify(publicFiles()) },
    experimental: { agentUpgrade: false },
    // `next dev` writes whole addresses, and the one that GitHub calls has the code of the login.
    logging: { incomingRequests: { ignore: [/^\/api\/auth\//] } },
  });
}
