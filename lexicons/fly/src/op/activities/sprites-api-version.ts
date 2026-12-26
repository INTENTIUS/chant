/**
 * The Sprites API version each call names (#5721).
 *
 * Fly runs two versions of Sprites, and one organization can hold Sprites of
 * both. A request names the version it speaks in `Sprites-Api-Version`:
 *
 *  - `2026-01-09` is the earlier API. Its OpenAPI description gives that value
 *    as the header's default, so naming it is the same as sending no header.
 *    Sprites 2 also answers it, except for the calls it dropped, which get a
 *    409 with the code `unsupported_on_sprites_2`.
 *  - `2026-12-01` is the Sprites 2 API.
 *
 * So one client serves both. It names `2026-01-09`, and does a dropped file
 * call through exec when it sees that 409. `SPRITES_API_VERSION=2026-12-01`
 * makes it name the Sprites 2 API and use exec without asking first.
 *
 * Services and tasks are the exception: the lexicon sends the earlier shapes,
 * so those calls name `2026-01-09` whatever the variable says.
 */

/** The request header that names the API version. */
export const SPRITES_API_VERSION_HEADER = "Sprites-Api-Version";
/** The earlier API. The default. */
export const SPRITES_1_API_VERSION = "2026-01-09";
/** The Sprites 2 API. */
export const SPRITES_2_API_VERSION = "2026-12-01";

export type SpritesApiVersion = typeof SPRITES_1_API_VERSION | typeof SPRITES_2_API_VERSION;

/** The configured version: `SPRITES_API_VERSION`, else the earlier API. Throws on any other value. Pure. */
export function resolveSpritesApiVersion(env: NodeJS.ProcessEnv = process.env): SpritesApiVersion {
  const v = env.SPRITES_API_VERSION;
  if (!v) return SPRITES_1_API_VERSION;
  if (v === SPRITES_1_API_VERSION || v === SPRITES_2_API_VERSION) return v;
  throw new Error(
    `SPRITES_API_VERSION is ${JSON.stringify(v)}: use ${SPRITES_1_API_VERSION} or ${SPRITES_2_API_VERSION}`,
  );
}

const API_PATH = /\/v1\/sprites(?=[/?]|$)/;
/** The families whose request and response shapes the lexicon speaks in the earlier version only. */
const EARLIER_SHAPE_PATH = /\/v1\/sprites\/[^/?]+\/(?:services|tasks)(?=[/?]|$)/;

/**
 * The version a request to `url` names. `undefined` for a URL outside the API,
 * such as a Sprite's own URL that `spriteUrl` polls. Pure.
 */
export function spritesApiVersionFor(
  url: string,
  env: NodeJS.ProcessEnv = process.env,
): SpritesApiVersion | undefined {
  if (!API_PATH.test(url)) return undefined;
  if (EARLIER_SHAPE_PATH.test(url)) return SPRITES_1_API_VERSION;
  return resolveSpritesApiVersion(env);
}

/**
 * Whether a response says the call does not exist on Sprites 2: a 409 with the
 * code `unsupported_on_sprites_2`. Any other 409 is an ordinary conflict. Pure.
 */
export function isUnsupportedOnSprites2(res: { status: number; text: string }): boolean {
  if (res.status !== 409) return false;
  try {
    return (JSON.parse(res.text) as { code?: unknown } | null)?.code === "unsupported_on_sprites_2";
  } catch {
    return false;
  }
}

/**
 * The message of the first `error` event in an NDJSON stream, or `undefined`.
 * Checkpoint and restore answer 200 and report a failure inside the stream.
 * `error` is a string there, and `{ code, message }` in other Sprites 2 streams. Pure.
 */
export function ndjsonError(text: string): string | undefined {
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let event: { type?: unknown; code?: unknown; error?: unknown } | null;
    try {
      event = JSON.parse(line) as typeof event;
    } catch {
      continue;
    }
    if (event?.type !== "error") continue;
    const body = event.error;
    if (typeof body === "string") return typeof event.code === "string" ? `${event.code}: ${body}` : body;
    const { code, message } = (body ?? {}) as { code?: string; message?: string };
    return [code, message].filter(Boolean).join(": ") || line.trim();
  }
  return undefined;
}
