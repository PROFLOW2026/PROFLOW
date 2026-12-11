import {
  decodeHebrewKeyboardLatin,
  resolveTextEncoding,
  shouldApplyHebrewKeyboardDecode,
} from '@/modules/external-storage/ui/cad/pf-cad-v3/hebrew-shx-decode';

export interface CadStyleFont {
  readonly name: string;
  readonly font?: string;
  readonly big?: string;
}

/**
 * Uses the viewer's Hebrew SHX decoder. When the style table has no Hebrew font,
 * a lowercase keyboard string is still decoded. PVC / Cu labels stay as written.
 */
export function decodeImportedCadText(
  text: string,
  style: string | undefined,
  styles: readonly CadStyleFont[] = [],
): string {
  const row = styles.find((item) => item.name === style);
  const resolved = resolveTextEncoding({
    text,
    styleName: style,
    fontFile: row?.font ?? '',
    bigFontFile: row?.big ?? '',
  });
  if (resolved.text !== text || /[\u0590-\u05FF]/.test(resolved.text)) return resolved.text;
  if (!shouldApplyHebrewKeyboardDecode(text, style)) return text;
  return decodeHebrewKeyboardLatin(text, style);
}
