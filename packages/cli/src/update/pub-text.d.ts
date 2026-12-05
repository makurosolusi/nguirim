/** `keys/nguirim.pub` is embedded as text at build time (bun `with { type: "text" }`). */
declare module "*.pub" {
  const text: string;
  export default text;
}
