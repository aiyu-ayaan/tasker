/**
 * Farbtöne, genau wie im Prototyp abgeleitet: Labels bekommen ihren Ton über
 * den Namen. Er wird nirgends gespeichert – gleicher Name, gleiche Farbe, ohne
 * Farbverwaltung.
 */
export function tagHue(tag: string): number {
  let h = 0;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
