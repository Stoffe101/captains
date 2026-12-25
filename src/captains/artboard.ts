import type { UploadChatImageAttachment } from "@t3tools/contracts";
import { type Block, constrain } from "./design.ts";
export const resolutions = [
  [1920, 1080],
  [2560, 1440],
  [3440, 1440],
] as const;
export type Point = { x: number; y: number };
export type Mark = {
  kind: "Pin" | "Arrow" | "Circle" | "Pen";
  points: Point[];
  note: string;
  color: string;
};
export type Picture = { url: string; name: string; aspect: number };
export type Board = {
  blocks: Block[];
  marks: Mark[];
  screen: Picture | null;
  refs: Picture[];
  size: number;
};
export type Version = { name: string; board: Board };
export type DocumentState = { board: Board; versions: Version[] };
export const widthOf = (s: number) => (s === 2 ? 1290 : 960);
export function resizeBoard(b: Board, size: number): Board {
  const width = widthOf(size),
    ratio = width / widthOf(b.size);
  const previous = widthOf(b.size),
    nativeWidth = b.screen?.aspect ? 540 * b.screen.aspect : 0;
  const scale = nativeWidth
    ? Math.min(width, nativeWidth) / Math.min(previous, nativeWidth)
    : ratio;
  const mapPoint = (p: Point) => ({
    x: Math.min(width, Math.max(0, Math.round((p.x - previous / 2) * scale + width / 2))),
    y: nativeWidth ? Math.min(540, Math.max(0, Math.round((p.y - 270) * scale + 270))) : p.y,
  });
  return {
    ...b,
    size,
    blocks: b.blocks.map((block) =>
      constrain({ ...block, x: block.x * ratio, w: block.w * ratio }, width),
    ),
    marks: b.marks.map((m) => ({
      ...m,
      points: m.points.map(mapPoint),
    })),
  };
}
export async function picture(file: File): Promise<Picture> {
  if (
    !["image/jpeg", "image/webp", "image/png"].includes(file.type) ||
    file.size > 25 * 1024 * 1024
  )
    throw Error("Choose a PNG, JPEG or WebP under 25 MiB.");
  const image = await createImageBitmap(file);
  try {
    if (!image.width || !image.height || image.width * image.height > 40000000)
      throw Error("Image dimensions exceed 40 megapixels.");
    const c = document.createElement("canvas");
    const scale = Math.min(1, 3440 / image.width, 2160 / image.height);
    c.width = Math.max(1, Math.round(image.width * scale));
    c.height = Math.max(1, Math.round(image.height * scale));
    c.getContext("2d")!.drawImage(image, 0, 0, c.width, c.height);
    return {
      aspect: c.width / c.height,
      url: c.toDataURL("image/jpeg", 0.94),
      name: file.name.slice(0, 100),
    };
  } finally {
    image.close();
  }
}
export function imageUpload(url: string, name: string): UploadChatImageAttachment {
  if (!/^data:image\/jpeg;base64,/.test(url)) throw Error("Image conversion failed.");
  const data = url.split(",")[1]!;
  const sizeBytes = (data.length * 3) / 4 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (sizeBytes > 10 * 1024 * 1024)
    throw Error("Image exceeds the attachment limit. Choose a smaller image.");
  return { type: "image", mimeType: "image/jpeg", sizeBytes, dataUrl: url, name: name + ".jpg" };
}
export async function renderBoard(el: SVGSVGElement, size: number) {
  const node = el.cloneNode(true) as SVGSVGElement;
  node.querySelectorAll("[data-editor]").forEach((n) => n.remove());
  const [w, h] = resolutions[size]!;
  node.setAttribute("width", String(w));
  node.setAttribute("height", String(h));
  node.removeAttribute("class");
  const data = new XMLSerializer().serializeToString(node);
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(data);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#0b1223";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(image, 0, 0, w, h);
  return imageUpload(canvas.toDataURL("image/jpeg", 0.94), "Annotated-" + w + "x" + h);
}
let handle: Promise<IDBDatabase> | undefined;
function database() {
  return (handle ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("captains-design-2", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("teams");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
export async function storeBoard(
  key: string,
  data?: DocumentState,
): Promise<DocumentState | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("teams", data ? "readwrite" : "readonly"),
      s = tx.objectStore("teams");
    const r = data ? s.put(data, key) : s.get(key);
    tx.oncomplete = () => resolve(data ? undefined : r.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
export function annotationText(b: Board) {
  const [w, h] = resolutions[b.size]!;
  return [
    "Preview " +
      w +
      " × " +
      h +
      ". Annotation coordinates are preview pixels. The annotated frame includes any letterboxing.",
    ...b.marks.map((m, i) => {
      const pts = m.points,
        position = (p: Point) =>
          Math.round((p.x * w) / widthOf(b.size)) + "," + Math.round((p.y * h) / 540);
      return (
        "#" +
        (i + 1) +
        " " +
        m.kind +
        " at " +
        position(pts[0]!) +
        (pts.length > 1 ? " to " + position(pts[pts.length - 1]!) : "") +
        " " +
        m.note
      );
    }),
  ].join("\n");
}
