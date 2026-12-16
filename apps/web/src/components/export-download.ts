/** The browser file name for a downloaded export: the server already restricts it, this is defence in depth. */
export function downloadName(filename: string): string {
  const safe = filename.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '');
  return safe === '' ? 'studio-export.spec.ts' : safe;
}

export const toBlobParts = (source: string): string[] => [source];

/** True when the text was copied. `clipboard` is undefined outside a secure context, so the call itself can throw. */
export async function copyText(clipboard: Pick<Clipboard, 'writeText'> | undefined, text: string): Promise<boolean> {
  try {
    await clipboard?.writeText(text);
    return clipboard !== undefined;
  } catch {
    return false;
  }
}
