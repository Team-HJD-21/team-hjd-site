const named = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', '\u00a0']]);

// Decode Pandoc's HTML text once. A literal entity in the source remains text.
export function decodePandocText(value) {
  return value.replace(/&(#(?:[xX][\da-fA-F]+|\d+)|[a-zA-Z]+);/g, (entity, token) => {
    if (named.has(token)) return named.get(token);
    if (!token.startsWith('#')) return entity;
    const hex = token[1]?.toLowerCase() === 'x';
    const point = Number.parseInt(token.slice(hex ? 2 : 1), hex ? 16 : 10);
    if (point <= 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return '\ufffd';
    return String.fromCodePoint(point);
  });
}
