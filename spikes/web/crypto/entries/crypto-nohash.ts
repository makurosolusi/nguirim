// trap probe: ristretto only, no hashes/hkdf/hmac extra
import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
(globalThis as any).__x = { ristretto255, ristretto255_hasher };
