// trap probe: also uses ed25519 signatures (not needed)
import { ed25519, ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
(globalThis as any).__x = { ed25519, ristretto255, ristretto255_hasher };
