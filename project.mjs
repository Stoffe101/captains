// Optional encrypted working tree companion. Bound memory even for large Unity assets.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
const BLOCK = 4 * 1024 * 1024,
  MAX = 64 * 1024 ** 3;
const omitted =
  /^(?:\.git|\.svn|\.hg|\.vs|\.idea|\.vscode|\.ssh|\.aws|\.claude|\.codex|\.t3|node_modules|\.gradle|\.next|\.venv|__pycache__|\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|id_rsa|id_ed25519|credentials(?:\..*)?|secrets?(?:\..*)?|.*\.(?:pfx|p12|key|pem|jks|keystore|captains|captain-request|captain-receipt|captain-link|captains\.project))$/i;
function validate(name) {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 1000 ||
    name
      .split("/")
      .some(
        (part) =>
          !part ||
          omitted.test(part) ||
          /[. ]$|[\\<>:"|?*\x00-\x1f]|^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(part),
      )
  )
    throw Error("Unsafe project path or excluded file.");
}
function children(root) {
  const list = [],
    skip = [],
    seen = new Set();
  let total = 0;
  function walk(dir, prefix) {
    for (const e of fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const name = prefix + e.name,
        file = path.join(dir, e.name);
      if (
        omitted.test(e.name) ||
        (!prefix &&
          e.isDirectory() &&
          /^(obj|bin|Temp|Logs|UserSettings|Library|Builds?|Cache|MemoryCaptures|Recordings)$/i.test(
            e.name,
          ))
      ) {
        skip.push(name);
        continue;
      }
      validate(name);
      if (e.isSymbolicLink()) throw Error("Linked project item. Resolve before transfer: " + name);
      if (e.isDirectory()) {
        walk(file, name + "/");
        continue;
      }
      const s = fs.lstatSync(file);
      if (
        !s.isFile() ||
        seen.has(name.toLowerCase()) ||
        list.length >= 100000 ||
        (total += s.size) > MAX
      )
        throw Error("Unsupported or oversized project at " + name);
      seen.add(name.toLowerCase());
      list.push([name, s.size, s.mtimeMs]);
    }
  }
  walk(root, "");
  return { list, skip, total };
}
export function projectInfo(root) {
  const { list, skip, total } = children(root);
  if (!list.length) throw Error("No eligible project files.");
  return { files: list.length, bytes: total, excluded: skip.slice(0, 40), omitted: skip.length };
}
function read(fd, size) {
  const b = Buffer.allocUnsafe(size);
  let offset = 0;
  while (offset < size) {
    const n = fs.readSync(fd, b, offset, size - offset);
    if (!n) throw Error("Unexpected end of project stream.");
    offset += n;
  }
  return b;
}
function write(fd, b) {
  let offset = 0;
  while (offset < b.length) {
    const n = fs.writeSync(fd, b, offset, b.length - offset);
    if (!n) throw Error("Project write failed.");
    offset += n;
  }
}
export function digestFile(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > MAX) throw Error("Unexpected file type or size.");
  const fd = fs.openSync(file, "r"),
    hash = createHash("sha256");
  try {
    for (let n = stat.size; n > 0; n -= BLOCK) hash.update(read(fd, Math.min(n, BLOCK)));
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}
export function packProject(root, file, created) {
  if (
    !path.relative(root, file).startsWith(".." + path.sep) &&
    !path.isAbsolute(path.relative(root, file))
  )
    throw Error("Save the package outside the project.");
  const { list, skip, total } = children(root);
  if (!list.length) throw Error("No eligible project files.");
  const key = randomBytes(32),
    out = fs.openSync(file, "wx", 0o600);
  created.push(file);
  let index = 0;
  function put(b) {
    const iv = randomBytes(12),
      c = createCipheriv("aes-256-gcm", key, iv);
    c.setAAD(Buffer.from(String(index++)));
    const data = Buffer.concat([
        iv,
        c.update(gzipSync(b, { level: 1 })),
        c.final(),
        c.getAuthTag(),
      ]),
      len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    write(out, len);
    write(out, data);
  }
  try {
    for (const [name, size] of list) {
      const src = path.join(root, name),
        fd = fs.openSync(src, "r");
      try {
        put(Buffer.from(JSON.stringify([name, size])));
        const hash = createHash("sha256");
        for (let n = size; n > 0; n -= BLOCK) {
          const b = read(fd, Math.min(BLOCK, n));
          hash.update(b);
          put(b);
        }
        if (hash.digest("hex") !== digestFile(src))
          throw Error("Source changed during export: " + name);
      } finally {
        fs.closeSync(fd);
      }
    }
    fs.fsyncSync(out);
    if (JSON.stringify(list) !== JSON.stringify(children(root).list))
      throw Error("Project changed during export. Try again when idle.");
  } finally {
    fs.closeSync(out);
  }
  return {
    format: 1,
    key: key.toString("hex"),
    files: list.length,
    bytes: total,
    excluded: skip.slice(0, 40),
    omitted: skip.length,
  };
}
export function restoreProject(meta, file, target, created) {
  if (
    meta?.format !== 1 ||
    !/^[a-f0-9]{64}$/.test(meta.key) ||
    !Number.isSafeInteger(meta.files) ||
    meta.files < 1 ||
    meta.files > 100000 ||
    !fs.lstatSync(file).isFile()
  )
    throw Error("Invalid project package.");
  const key = Buffer.from(meta.key, "hex"),
    fd = fs.openSync(file, "r"),
    seen = new Set();
  let index = 0,
    total = 0;
  function get(max) {
    const length = read(fd, 4).readUInt32BE();
    if (length < 28 || length > BLOCK + 65536) throw Error("Invalid project frame.");
    const b = read(fd, length),
      d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
    d.setAAD(Buffer.from(String(index++)));
    d.setAuthTag(b.subarray(-16));
    return gunzipSync(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]), {
      maxOutputLength: max,
    });
  }
  try {
    if (target && fs.readdirSync(target).some((n) => n !== ".git"))
      throw Error("Project recovery requires an empty destination directory.");
    if (
      target &&
      fs.statfsSync(target).bavail * fs.statfsSync(target).bsize < meta.bytes + 64 * 1024 ** 2
    )
      throw Error("Insufficient space for project.");
    for (let i = 0; i < meta.files; i++) {
      const [name, size] = JSON.parse(get(8192));
      validate(name);
      if (
        seen.has(name.toLowerCase()) ||
        !Number.isSafeInteger(size) ||
        size < 0 ||
        (total += size) > MAX
      )
        throw Error("Invalid project index.");
      seen.add(name.toLowerCase());
      let out, filename;
      const hash = createHash("sha256");
      if (target && created) {
        filename = path.join(target, ...name.split("/"));
        let p = target;
        for (const part of name.split("/").slice(0, -1)) {
          p = path.join(p, part);
          if (!fs.existsSync(p)) {
            fs.mkdirSync(p);
            created.dirs.push(p);
          }
          if (!fs.lstatSync(p).isDirectory()) throw Error("Unexpected project directory.");
        }
        out = fs.openSync(filename, "wx", 0o600);
        created.push(filename);
      }
      try {
        for (let n = size; n > 0; n -= BLOCK) {
          const len = Math.min(n, BLOCK),
            b = get(len);
          if (b.length !== len) throw Error("Project size mismatch.");
          hash.update(b);
          if (out !== undefined) write(out, b);
        }
      } finally {
        if (out !== undefined) fs.closeSync(out);
      }
      if (filename && digestFile(filename) !== hash.digest("hex"))
        throw Error("Project file verification failed.");
    }
    if (total !== meta.bytes || fs.readSync(fd, Buffer.alloc(1)) !== 0)
      throw Error("Project length mismatch.");
  } finally {
    fs.closeSync(fd);
  }
}
