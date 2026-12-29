import { isLoginReady, ownerToken, TOKEN_SECONDS } from "../../../lib/login/server";

/**
 * The token for the API (spec 05, section 1). No CORS: only a page of this site can read it.
 * `login` comes only from the settings of the server, so every 401 has the same answer and does not
 * tell why.
 */
export async function GET(request: Request): Promise<Response> {
  const token = await ownerToken(request.headers.get("cookie"));
  const headers = { "Cache-Control": "no-store" };
  return token === null
    ? Response.json({ login: isLoginReady() }, { status: 401, headers })
    : Response.json({ token, seconds: TOKEN_SECONDS }, { headers });
}
