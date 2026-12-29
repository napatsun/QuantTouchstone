import { notFound } from "next/navigation";
import { connection } from "next/server";

/**
 * Every address without a page, so that the 404 page has the shell and the language. Dynamic: Next.js
 * would keep a static one together with the nonce of its first visitor.
 */
export default async function Missing() {
  await connection();
  notFound();
}
