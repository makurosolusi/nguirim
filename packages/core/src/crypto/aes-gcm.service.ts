/** AES-256-GCM through WebCrypto (Bun and browsers); sealed output is ciphertext || 16-byte tag. */

/** Import a raw 32-byte AES-GCM key. */
export const importAesKey = (raw: Uint8Array): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

const params = (iv: Uint8Array, aad: Uint8Array) => ({
  name: "AES-GCM",
  iv: iv,
  additionalData: aad,
});

/** Encrypt `plain`; returns ciphertext || tag. */
export async function gcmSeal(
  key: CryptoKey,
  iv: Uint8Array,
  aad: Uint8Array,
  plain: Uint8Array,
): Promise<Uint8Array> {
  const out = await crypto.subtle.encrypt(params(iv, aad), key, plain);
  return new Uint8Array(out);
}

/** Decrypt ciphertext || tag; rejects (OperationError) when the tag does not verify. */
export async function gcmOpen(
  key: CryptoKey,
  iv: Uint8Array,
  aad: Uint8Array,
  sealed: Uint8Array,
): Promise<Uint8Array> {
  const out = await crypto.subtle.decrypt(params(iv, aad), key, sealed);
  return new Uint8Array(out);
}
