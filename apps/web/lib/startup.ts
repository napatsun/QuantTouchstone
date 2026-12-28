/** Checks that must pass before the web server starts (spec 02, section 9). */

const MIN_SECRET_BYTES = 32;

type Environment = Record<string, string | undefined>;

/** Without the spaces around it, like the API: both must sign with the same bytes. */
export function setting(name: string, env: Environment = process.env): string {
  return env[name]?.trim() ?? "";
}

/** Throws when the environment is not safe to start with. The message never contains a value. */
export function checkEnvironment(env: Environment): void {
  const runMode = env.RUN_MODE ?? "local";
  if (runMode !== "local" && runMode !== "hosted") {
    throw new Error("RUN_MODE must be 'local' or 'hosted'");
  }

  if (runMode === "hosted") {
    // Data of Alpaca and Finnhub stays on the computer of the owner (spec 11, section 5).
    const key = Object.keys(env)
      .filter((name) => /^(ALPACA|FINNHUB)_/.test(name) && setting(name, env) !== "")
      .sort()[0];
    if (key !== undefined) {
      throw new Error(`${key} must not be set when RUN_MODE is hosted`);
    }
  }

  const required = ["API_JWT_SECRET", "AUTH_SECRET"];
  if (runMode === "hosted") {
    required.push("VISITOR_TICKET_SECRET", "VISITOR_HASH_SECRET");
  }

  for (const name of required) {
    const value = setting(name, env);
    if (value === "") {
      throw new Error(`${name} is empty`);
    }
    if (new TextEncoder().encode(value).length < MIN_SECRET_BYTES) {
      throw new Error(`${name} is shorter than ${MIN_SECRET_BYTES} bytes`);
    }
  }

  if (!/^[0-9]*$/.test(setting("OWNER_GITHUB_ID", env))) {
    throw new Error("OWNER_GITHUB_ID must be the number of a GitHub account, not its name");
  }
  checkOrigin(setting("WEB_ORIGIN", env), runMode === "hosted");
}

function checkOrigin(origin: string, isHosted: boolean): void {
  if (isHosted && !origin.startsWith("https://")) {
    throw new Error("WEB_ORIGIN must start with https:// when RUN_MODE is hosted");
  }
  // The API compares it letter by letter, so a path or a "/" at the end would not work there.
  const isOrigin = /^https?:/.test(origin) && URL.parse(origin)?.origin === origin;
  if (origin !== "" && !isOrigin) {
    throw new Error("WEB_ORIGIN must be an address without a path, like http://127.0.0.1:3000");
  }
}
