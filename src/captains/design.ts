export type Block = { label: string; color: string; x: number; y: number; w: number; h: number };
export const initialLayout: Block[] = [
  { label: "Workbench", color: "#a78bfa", x: 50, y: 50, w: 270, h: 110 },
  { label: "Plant shelf", color: "#5ac69c", x: 360, y: 50, w: 300, h: 80 },
  { label: "Aquarium", color: "#54adf1", x: 340, y: 230, w: 320, h: 150 },
  { label: "Storage", color: "#e5b16a", x: 770, y: 50, w: 140, h: 350 },
];
export const bound = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, Math.round(n / 10) * 10));
export function constrain(b: Block, width = 960): Block {
  const w = bound(b.w, 70, width),
    h = bound(b.h, 50, 540);
  return { ...b, w, h, x: bound(b.x, 0, width - w), y: bound(b.y, 0, 540 - h) };
}
export function designData(blocks: Block[], width = 960) {
  return JSON.stringify({ format: "captain-design-1", width, height: 540, blocks });
}
export function parseDesign(text: string, width = 960): Block[] {
  if (text.length > 40000) throw Error();
  const input =
    text.match(/```(?:json)?\s*([^\x60]*?"captain-design-1"[^\x60]*?)```/i)?.[1] ?? text;
  const d = JSON.parse(input);
  if (
    d.format !== "captain-design-1" ||
    d.width !== width ||
    d.height !== 540 ||
    !Array.isArray(d.blocks) ||
    d.blocks.length > 40
  )
    throw Error();
  return d.blocks.map(({ label, color, x, y, w, h }: Block) => {
    if (
      typeof label !== "string" ||
      label.length > 36 ||
      typeof color !== "string" ||
      !/^#[0-9a-f]{6}$/i.test(color) ||
      ![x, y, w, h].every(Number.isFinite)
    )
      throw Error();
    return constrain({ label, color, x, y, w, h }, width);
  });
}
