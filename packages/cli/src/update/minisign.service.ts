import { ErrorCode } from "@nguirim/shared";
import { ed25519 } from "@noble/curves/ed25519.js";
import { CliError } from "../io/exit.service.ts";

const ALG_LEN = 2;
const KEY_ID_LEN = 8;
const SIG_LEN = 64;
const PK_LEN = 32;
const TRUSTED_PREFIX = "trusted comment: ";

const LEGACY = "Ed";
const PREHASHED = "ED";

function fail(why: string): never {
  throw new CliError(
    ErrorCode.BAD_REQUEST,
    `Release signature check failed (${why}); retry in a minute in case a release was just published, otherwise reinstall from the official release page.`,
  );
}

function b64(line: string | undefined, min: number, what: string): Uint8Array {
  if (line === undefined) return fail(`${what} missing`);
  const bytes = new Uint8Array(Buffer.from(line.trim(), "base64"));
  return bytes.length >= min ? bytes : fail(`${what} malformed`);
}

/**
 * Verifies a minisign signature (legacy `Ed` or prehashed `ED`) of `message`, including the
 * global signature over the trusted comment. Returns the trusted comment text.
 */
export function verifyMinisign(pubText: string, sigText: string, message: Uint8Array): string {
  const pub = b64(pubText.split("\n")[1], ALG_LEN + KEY_ID_LEN + PK_LEN, "public key");
  if (String.fromCharCode(pub[0] as number, pub[1] as number) !== LEGACY)
    return fail("unsupported public key type");
  const lines = sigText.split("\n");
  const sigBlob = b64(lines[1], ALG_LEN + KEY_ID_LEN + SIG_LEN, "signature");
  const trustedLine = lines[2] ?? "";
  if (!trustedLine.startsWith(TRUSTED_PREFIX)) return fail("trusted comment missing");
  const trusted = trustedLine.slice(TRUSTED_PREFIX.length).replace(/\r$/, "");
  const globalSig = b64(lines[3], SIG_LEN, "global signature").subarray(0, SIG_LEN);

  const alg = String.fromCharCode(sigBlob[0] as number, sigBlob[1] as number);
  const sigKeyId = sigBlob.subarray(ALG_LEN, ALG_LEN + KEY_ID_LEN);
  const pubKeyId = pub.subarray(ALG_LEN, ALG_LEN + KEY_ID_LEN);
  if (Buffer.compare(sigKeyId, pubKeyId) !== 0) return fail("signed with a different key");
  const pk = pub.subarray(ALG_LEN + KEY_ID_LEN, ALG_LEN + KEY_ID_LEN + PK_LEN);
  const sig = sigBlob.subarray(ALG_LEN + KEY_ID_LEN, ALG_LEN + KEY_ID_LEN + SIG_LEN);

  let signed: Uint8Array;
  if (alg === LEGACY) signed = message;
  else if (alg === PREHASHED)
    signed = new Uint8Array(new Bun.CryptoHasher("blake2b512").update(message).digest());
  else return fail("unknown signature algorithm");

  if (!ed25519.verify(sig, signed, pk)) return fail("file does not match its signature");
  const globalMsg = new Uint8Array([...sig, ...new TextEncoder().encode(trusted)]);
  if (!ed25519.verify(globalSig, globalMsg, pk)) return fail("trusted comment was altered");
  return trusted;
}
