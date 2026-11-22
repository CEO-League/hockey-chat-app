
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  bodyOf,
  handlerError,
  json,
  services,
} from "../_shared/streamRuntime.ts";
import { syncTeams } from "../_shared/streamService.mjs";
import { maintainConfiguration } from "../_shared/streamConfiguration.mjs";

async function sameSecret(actual: string, expected: string) {
  const digest = async (value: string) =>
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(value)
      )
    );

  const [a, b] = await Promise.all([
    digest(actual),
    digest(expected),
  ]);

  let difference = 0;

  for (let i = 0; i < a.length; i++) {
    difference |= a[i] ^ b[i];
  }

  return difference === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  const expected = Deno.env.get("STREAM_SYNC_SECRET");
  const actual =
    req.headers.get("Authorization")?.replace(/^Bearer /i, "") ?? "";

  if (!expected || !(await sameSecret(actual, expected))) {
    return json({ error: "Unauthorized." }, 401);
  }

  try {
    const { db, stream } = services();

    const body = await bodyOf(req);

    if (body.action === "check" || body.action === "configure") {
      const result = await maintainConfiguration(stream, {
        repair: body.action === "configure",
        log: (record: unknown) => console.info(JSON.stringify(record)),
      });
      return json(result, result.ok ? 200 : 503);
    }
    if (body.action !== undefined && body.action !== "sync") {
      return json({ error: "Unknown action." }, 400);
    }

    // Ignore webhook row payloads; always read authoritative database state.

    const result = await syncTeams(db, stream);

    return json(result, result.busy ? 503 : 200);
  } catch (error) {
    return handlerError(error);
  }
});
