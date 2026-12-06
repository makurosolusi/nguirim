/** GitHub repo slug; the only place it is written. */
export const REPO = "makurosolusi/nguirim";
export const REPO_URL = `https://github.com/${REPO}`;
export const RELEASES_URL = `${REPO_URL}/releases/latest`;
export const PROTOCOL_URL = `${REPO_URL}/blob/main/docs/protocol.md`;
export const INSTALL_COMMAND = `curl -fsSL ${RELEASES_URL}/download/install.sh | sh`;
/** Relay the CLI uses when nothing else is configured (packages/cli). */
export const DEFAULT_RELAY = "https://nguirim.malikkurosaki.com";
/** Placeholder relay used in self-hosting examples. */
export const EXAMPLE_RELAY = "https://relay.example.com";
/** Sample three-word code shown across the page. */
export const EXAMPLE_CODE = "sapi-kuda-kerbau";
