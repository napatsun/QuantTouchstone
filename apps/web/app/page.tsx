import { connection } from "next/server";

import { Login } from "../components/login";
import { isLoginReady } from "../lib/login/server";
import { login as texts } from "../messages/th.json";

/** Only texts of ours: what is in the address is never shown. */
function problem(error: string | string[] | undefined): string | null {
  if (error === undefined) {
    return null;
  }
  const { AccessDenied, OAuthCallbackError, other } = texts.errors;
  return error === "AccessDenied"
    ? AccessDenied
    : error === "OAuthCallbackError"
      ? OAuthCallbackError
      : other;
}

export default async function Home({ searchParams }: PageProps<"/">) {
  await connection(); // the settings are those of the server that runs, not of the build
  const shown = problem((await searchParams).error);
  return (
    <main>
      <h1>QuantTouchstone</h1>
      <p>กำลังพัฒนา</p>
      <h2>{texts.title}</h2>
      <p>{texts.demo}</p>
      {shown !== null && <p role="alert">{shown}</p>}
      {isLoginReady() ? <Login texts={texts} /> : <p>{texts.unavailable}</p>}
    </main>
  );
}
