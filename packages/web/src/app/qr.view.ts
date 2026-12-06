// QR code as one SVG <path> built with DOM APIs (no innerHTML: Trusted Types is 'none').
import { encode } from "./vendor/uqr.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
/** Quiet zone in modules; the CSS adds padding on top. */
const QUIET_ZONE = 2;

/** SVG path data for a module matrix: one horizontal run of dark modules per `M..h..v1h..z`. */
export function qrPath(matrix: boolean[][]): string {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let end = x;
      while (row[end + 1]) end++;
      const len = end - x + 1;
      parts.push(`M${x} ${y}h${len}v1h-${len}z`);
      x = end;
    }
  });
  return parts.join("");
}

/** Replace the contents of `svg` with the QR code for `text` (low error correction: links are short). */
export function renderQr(svg: SVGElement, text: string): void {
  const { size, data } = encode(text, { ecc: "L", border: QUIET_ZONE });
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", qrPath(data));
  path.setAttribute("fill", "#000");
  svg.replaceChildren(path);
}
