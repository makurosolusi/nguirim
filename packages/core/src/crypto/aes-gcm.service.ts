/** AES-256-GCM through WebCrypto (Bun and browsers); sealed output is ciphertext || 16-byte tag. */

import { plainBytes } from "./bytes.util.ts";

/** Import a raw 32-byte AES-GCM key. */
export const importAesKey = (raw: Uint8Array): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", plainBytes(raw), "AES-GCM", false, ["encrypt", "decrypt"]);

const params = (iv: Uint8Array, aad: Uint8Array) => ({
  name: "AES-GCM",
  iv: plainBytes(iv),
  additionalData: plainBytes(aad),
});

/** Encrypt `plain`; returns ciphertext || tag. */
export async function gcmSeal(
  key: CryptoKey,
  iv: Uint8Array,
  aad: Uint8Array,
  plain: Uint8Array,
): Promise<Uint8Array> {
  const out = await crypto.subtle.encrypt(params(iv, aad), key, plainBytes(plain));
  return new Uint8Array(out);
}

/** Decrypt ciphertext || tag; rejects (OperationError) when the tag does not verify. */
export async function gcmOpen(
  key: CryptoKey,
  iv: Uint8Array,
  aad: Uint8Array,
  sealed: Uint8Array,
): Promise<Uint8Array> {
  const out = await crypto.subtle.decrypt(params(iv, aad), key, plainBytes(sealed));
  return new Uint8Array(out);
}
