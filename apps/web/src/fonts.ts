import robotoRegularUrl from "./assets/fonts/Roboto-Regular.ttf?url";
import robotoBoldUrl from "./assets/fonts/Roboto-Bold.ttf?url";

/**
 * Roboto (Regular + Bold) base64, loaded once and cached. We embed a real
 * Unicode TTF into the PDF so the document renders identically on any system —
 * the glyphs travel inside the file rather than depending on the viewer's
 * installed fonts. This also lets jsPDF measure Unicode punctuation (em dashes,
 * curly quotes, ellipsis) correctly, so lines wrap instead of overflowing.
 */
export interface RobotoFonts {
  regular: string;
  bold: string;
}

let cache: Promise<RobotoFonts> | null = null;

async function fetchAsBase64(url: string): Promise<string> {
  const buf = await (await fetch(url)).arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const CHUNK = 0x8000; // avoid call-stack limits on String.fromCharCode(...args)
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function loadRobotoFonts(): Promise<RobotoFonts> {
  if (!cache) {
    cache = Promise.all([
      fetchAsBase64(robotoRegularUrl),
      fetchAsBase64(robotoBoldUrl),
    ]).then(([regular, bold]) => ({ regular, bold }));
  }
  return cache;
}
