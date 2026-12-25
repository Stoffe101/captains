// Shared by the Windows companion and the desktop frontend. No passphrase in URLs or storage.
export type Link = { port: number; secret: string };
export function parseLink(text: string): Link {
  const { port, secret } = JSON.parse(text);
  if (
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    typeof secret !== "string" ||
    !/^[a-f0-9]{64}$/.test(secret)
  )
    throw Error("Invalid link file.");
  return { port, secret };
}
async function key(link: Link) {
  return crypto.subtle.importKey(
    "raw",
    Uint8Array.from(link.secret.match(/../g)!, (x) => parseInt(x, 16)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
export async function seal(link: Link, context: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) },
    await key(link),
    new TextEncoder().encode(JSON.stringify(value)),
  );
  const data = new Uint8Array(12 + encrypted.byteLength);
  data.set(iv);
  data.set(new Uint8Array(encrypted), 12);
  return data;
}
export async function openEnvelope(link: Link, context: string, body: ArrayBuffer) {
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(body, 0, 12),
      additionalData: new TextEncoder().encode(context),
    },
    await key(link),
    body.slice(12),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}
export type Health = {
  name: string;
  continuity?: string;
  provider: string;
  model: string;
  messages: number;
  missingAttachments: number;
  projectFiles: number;
  projectBytes: number;
};
export type ResponseData = {
  rows?: Health[];
  file?: string;
  receipt?: unknown;
  ticket?: string;
  project?: { files: number; bytes: number; excluded: string[]; omitted: number };
  error?: string;
};
export async function exchange(link: Link, request: object): Promise<ResponseData> {
  const base = "http://127.0.0.1:" + link.port + "/";
  const opts = {
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  } as const;
  let data: ResponseData;
  try {
    const challenge = await (
      await fetch(base + "challenge", { ...opts, signal: AbortSignal.timeout(6000) })
    ).text();
    if (!/^[a-f0-9]{48}$/.test(challenge)) throw Error();
    const result = await fetch(base + challenge, {
      ...opts,
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: await seal(link, "request:" + challenge, request),
    });
    data = await openEnvelope(link, "response:" + challenge, await result.arrayBuffer());
  } catch {
    throw Error(
      "Connection interrupted. Check the Windows companion and inspect the destination before retrying.",
    );
  }
  if (data.error) throw Error(data.error);
  return data;
}
