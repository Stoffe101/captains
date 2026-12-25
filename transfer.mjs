// Local companion. No network, provider calls, or SQLite writes.
import { projectInfo, packProject, restoreProject, digestFile } from "./project.mjs";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync, createHash } from "node:crypto";
import { gzipSync, gunzipSync, zstdDecompressSync } from "node:zlib";

const magic = Buffer.from("CAPTEAM1"),
  MB = 1024 ** 2,
  maxEntry = 192 * MB,
  maxTotal = 1024 * MB;
const idPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const fail = (ok, msg) => {
  if (!ok) throw Error(msg);
};
const sha = (b) => createHash("sha256").update(b).digest("hex");
const same = (a, b) => typeof a === "string" && typeof b === "string" && path.relative(a, b) === "";
const prefix = "orchestration_v2_projection_";
function dbRead(file, f) {
  const db = new DatabaseSync(file, { readOnly: true, enableDoubleQuotedStringLiterals: false });
  try {
    db.exec("PRAGMA query_only=ON; BEGIN");
    return f(db);
  } finally {
    db.close();
  }
}
function read(file, max = maxEntry) {
  const s = fs.lstatSync(file);
  fail(s.isFile() && s.size <= max, "Expected a regular file within the transfer size limit.");
  const b = fs.readFileSync(file);
  fail(
    b.length === s.size && s.mtimeMs === fs.statSync(file).mtimeMs,
    "File changed while reading. Pause and export again.",
  );
  return b;
}
function files(root, depth = 0) {
  if (!fs.existsSync(root)) return [];
  fail(!fs.lstatSync(root).isSymbolicLink(), "Linked provider directories are unsupported.");
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(root, e.name);
    if (e.isSymbolicLink()) throw Error("Linked provider paths are unsupported.");
    return e.isFile() ? [p] : e.isDirectory() && depth ? files(p, depth - 1) : [];
  });
}
function candidates({ claude, codex }) {
  return {
    claudeAgent: files(path.join(claude, "projects"), 1),
    codex: ["sessions", "archived_sessions"].flatMap((d) => files(path.join(codex, d), 3)),
  };
}
function matches(list, driver, id) {
  return list[driver].filter((f) =>
    driver === "claudeAgent"
      ? path.basename(f).toLowerCase() === id.toLowerCase() + ".jsonl"
      : new RegExp("-" + id + "(?:_[0-9a-f-]{36})?\\.jsonl(?:\\.zst)?$", "i").test(f),
  );
}
function validate(request) {
  const { snapshot, keys, root } = request;
  fail(
    request.format === "captain-request-1" &&
      snapshot?.format === "captains-local-v1" &&
      path.isAbsolute(root) &&
      snapshot.profiles?.length >= 1 &&
      snapshot.profiles.length <= 20 &&
      keys?.length === snapshot.profiles.length,
    "Invalid team selection.",
  );
  const ids = new Set();
  for (const p of snapshot.profiles) {
    fail(
      p.id && !ids.has(p.id) && JSON.stringify([p.environmentId, p.projectId]) === snapshot.team,
      "Mixed projects or duplicate thread.",
    );
    ids.add(p.id);
  }
}
function notePath(root, threadId) {
  const name = ("captain-" + threadId.replace(/[^a-zA-Z0-9_-]/g, "-")).slice(0, 64);
  return path.join(root, name, "CAPTAIN.md");
}
function sourceRows(o) {
  const { request } = o;
  validate(request);
  return dbRead(o.db, (db) =>
    request.snapshot.profiles.map((p) => {
      const row = db
        .prepare(
          "SELECT t.payload_json AS thread,n.payload_json AS provider,p.workspace_root FROM " +
            prefix +
            "threads t JOIN " +
            prefix +
            "provider_threads n ON n.provider_thread_id=t.active_provider_thread_id AND n.thread_id=t.thread_id JOIN projection_projects p ON p.project_id=t.project_id WHERE t.thread_id=? AND t.project_id=? AND t.deleted_at IS NULL AND t.archived_at IS NULL AND p.deleted_at IS NULL",
        )
        .get(p.id, p.projectId);
      fail(
        row && same(row.workspace_root, request.root),
        "Wrong database, missing provider, or wrong project.",
      );
      const t = JSON.parse(row.thread),
        n = JSON.parse(row.provider);
      const driver = n.driver,
        id = n.nativeThreadRef?.nativeId;
      fail(
        t.group?.id === ("captain-" + p.id.replace(/[^a-zA-Z0-9_-]/g, "-")).slice(0, 64) &&
          !t.worktreePath &&
          !t.lineage?.parentThreadId,
        "Expected a root-checkout Captain.",
      );
      fail(
        ["claudeAgent", "codex"].includes(driver) &&
          n.providerInstanceId === driver &&
          idPattern.test(id) &&
          n.nativeThreadRef.strength === "strong",
        "Unsupported provider or missing native ID.",
      );
      const run = db
        .prepare(
          "SELECT status FROM " + prefix + "runs WHERE thread_id=? ORDER BY ordinal DESC LIMIT 1",
        )
        .get(p.id);
      fail(
        ["completed", "interrupted"].includes(run?.status) &&
          !n.pendingBackgroundTasks?.length &&
          !db
            .prepare(
              "SELECT 1 FROM " +
                prefix +
                "runs WHERE thread_id=? AND status IN ('queued','running','starting','preparing','waiting')",
            )
            .get(p.id) &&
          t.modelSelection?.instanceId === driver &&
          !!t.modelSelection?.model,
        "Finish or safely pause all selected Captains first.",
      );
      const messages = db
        .prepare(
          "SELECT payload_json FROM " +
            prefix +
            "messages WHERE thread_id=? ORDER BY created_at,message_id",
        )
        .iterate(p.id);
      const archive = [];
      let size = 0;
      for (const { payload_json } of messages) {
        size += Buffer.byteLength(payload_json) + 1;
        fail(size < maxEntry, "Chat archive too large.");
        archive.push(payload_json);
      }
      fail(archive.length, "No saved messages.");
      let continuity;
      for (let i = archive.length - 1; i >= 0; i--) {
        const msg = JSON.parse(archive[i]);
        if (msg.role !== "assistant") continue;
        if (typeof msg.text === "string" && /^CAPTAIN-(BEFORE|AFTER)\b/.test(msg.text.trim()))
          continuity = msg.text.trim().slice(0, 3200);
        break;
      }
      return {
        driver,
        id,
        model: t.modelSelection,
        continuity,
        archive: Buffer.from(archive.join("\n") + "\n"),
        count: archive.length,
        stamp: t.updatedAt,
      };
    }),
  );
}
// Rewrite only structural working directory fields, never previous messages or commands.
function transcript(bytes, { driver, id }, source, target, nextId = id) {
  let started = false,
    hasUser = false,
    hasReply = false,
    found = false;
  // Codex replays the last settings event over the session header on resume.
  function remap(settings) {
    if (!settings) return;
    if (settings.cwd) {
      fail(same(settings.cwd, source), "Codex changed workspace. Transfer a single checkout only.");
      settings.cwd = target;
    }
    if (Array.isArray(settings.runtime_workspace_roots)) {
      settings.runtime_workspace_roots = settings.runtime_workspace_roots.map((root) => {
        fail(same(root, source), "Multiple Codex workspace roots are unsupported.");
        return target;
      });
    }
  }
  const out = bytes
    .toString("utf8")
    .split("\n")
    .map((line) => {
      if (!line.trim()) return line;
      const r = JSON.parse(line);
      if (driver === "claudeAgent") {
        const rewrite = r.sessionId === id && nextId !== id;
        if (r.sessionId === id) {
          found = true;
          r.sessionId = nextId;
        }
        if (r.type === "user") hasUser = true;
        if (r.type === "assistant") hasReply = true;
        if (r.cwd && same(r.cwd, source)) {
          started = true;
          r.cwd = target;
          return JSON.stringify(r);
        }
        if (rewrite) return JSON.stringify(r);
      } else {
        if (r.type === "session_meta") {
          fail(
            !found &&
              r.payload.id === id &&
              same(r.payload.cwd, source) &&
              !r.payload.forked_from_id &&
              !r.payload.history_base,
            "Wrong Codex session, folder or dependent fork.",
          );
          found = started = true;
          r.payload.id = nextId;
          remap(r.payload);
          return JSON.stringify(r);
        }
        if (r.type === "event_msg" && r.payload?.type === "thread_settings_applied") {
          fail(!r.payload.thread_id || r.payload.thread_id === id, "Foreign Codex settings event.");
          if (r.payload.thread_id) r.payload.thread_id = nextId;
          remap(r.payload.thread_settings);
          return JSON.stringify(r);
        }
        if (r.type === "response_item" && r.payload?.type === "message") {
          if (r.payload.role === "user") hasUser = true;
          if (r.payload.role === "assistant") hasReply = true;
        }
        if (r.type === "turn_context" && same(r.payload?.cwd, source)) {
          r.payload.cwd = target;
          return JSON.stringify(r);
        }
      }
      return line;
    });
  fail(found && started && hasUser && hasReply, "Incomplete session or project path mismatch.");
  return same(source, target) && id === nextId ? bytes : Buffer.from(out.join("\n"));
}
// Each archive has a fresh key. Authenticate the whole index and all compressed entries before parsing.
function key(password, salt) {
  fail(typeof password === "string" && password.length >= 12, "Use at least 12 characters.");
  return scryptSync(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * MB });
}
function pack(password, manifest, entries) {
  const index = Buffer.from(JSON.stringify(manifest)),
    size = Buffer.alloc(4);
  fail(index.length < 4 * MB, "Metadata too large.");
  size.writeUInt32BE(index.length);
  const salt = randomBytes(16),
    iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(password, salt), iv);
  c.setAAD(magic);
  return Buffer.concat([
    magic,
    salt,
    iv,
    ...[size, index, ...entries].map((b) => c.update(b)),
    c.final(),
    c.getAuthTag(),
  ]);
}
function unpack(file, password) {
  const b = read(file, 512 * MB);
  fail(b.length > 56 && b.subarray(0, 8).equals(magic), "Unsupported transfer file.");
  const d = createDecipheriv("aes-256-gcm", key(password, b.subarray(8, 24)), b.subarray(24, 36));
  d.setAAD(magic);
  d.setAuthTag(b.subarray(-16));
  let plain;
  try {
    plain = Buffer.concat([d.update(b.subarray(36, -16)), d.final()]);
  } catch {
    throw Error("Wrong passphrase or damaged transfer file.");
  }
  const n = plain.readUInt32BE();
  fail(n < 4 * MB, "Invalid index.");
  const m = JSON.parse(plain.subarray(4, n + 4));
  validate(m.request);
  let offset = n + 4,
    total = 0;
  fail(
    m.sessions.length === m.request.snapshot.profiles.length &&
      new Set(m.sessions.map((s) => s.id)).size === m.sessions.length,
    "Session count mismatch.",
  );
  for (const s of m.sessions)
    fail(["claudeAgent", "codex"].includes(s.driver) && idPattern.test(s.id), "Invalid provider.");
  const entries = m.parts.map((part) => {
    fail(
      Number.isSafeInteger(part.bytes) &&
        part.bytes > 0 &&
        part.size > 0 &&
        part.size <= maxEntry &&
        (total += part.size) <= maxTotal,
      "Invalid entry.",
    );
    const chunk = plain.subarray(offset, (offset += part.bytes));
    return () => {
      const data = gunzipSync(chunk, { maxOutputLength: part.size });
      fail(data.length === part.size && sha(data) === part.hash, "Entry integrity failure.");
      return data;
    };
  });
  fail(offset === plain.length, "Unexpected data.");
  return { m, entries };
}
function writeNew(file, data, created) {
  const fd = fs.openSync(file, "wx", 0o600);
  created.push(file);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fail(sha(read(file, 512 * MB)) === sha(data), "File verification failed.");
}
function transaction(work) {
  const created = [];
  created.dirs = [];
  try {
    return work(created);
  } catch (error) {
    const failed = [];
    for (const file of created.reverse())
      try {
        fs.unlinkSync(file);
      } catch {
        failed.push(file);
      }
    for (const dir of created.dirs.reverse()) {
      try {
        fs.rmdirSync(dir);
      } catch {}
    }
    if (failed.length) throw Error("Rollback incomplete. Review " + failed.join(", "));
    throw error;
  }
}
export function exportTeam(o) {
  const rows = sourceRows(o),
    list = candidates(o),
    parts = [],
    entries = [],
    sessions = [],
    sources = [];
  let total = 0;
  function add(bytes) {
    fail(
      bytes.length > 0 && bytes.length <= maxEntry && (total += bytes.length) <= maxTotal,
      "Transfer too large.",
    );
    const data = gzipSync(bytes, { level: 3 });
    entries.push(data);
    parts.push({ hash: sha(bytes), bytes: data.length, size: bytes.length });
    return parts.length - 1;
  }
  const attachments = path.join(path.dirname(o.db), "attachments");
  const names = files(attachments).map((p) => path.basename(p));
  for (const { archive, ...s } of rows) {
    const paths = matches(list, s.driver, s.id);
    fail(paths.length === 1, "Missing or ambiguous native session for " + s.id);
    const raw = read(paths[0]);
    sources.push([paths[0], sha(raw)]);
    const b = paths[0].endsWith(".zst")
      ? zstdDecompressSync(raw, { maxOutputLength: maxEntry })
      : raw;
    transcript(b, s, o.request.root, o.request.root);
    const assets = {};
    for (const line of archive.toString().trimEnd().split("\n")) {
      for (const a of JSON.parse(line).attachments ?? []) {
        fail(/^[\w-]{1,160}$/.test(a.id), "Invalid attachment identifier.");
        const name = names.find(
          (f) => f.startsWith(a.id + ".") && /^[\w-]+\.[a-z0-9]{1,10}$/i.test(f),
        );
        if (!name) {
          assets[a.id] = null;
          continue;
        }
        if (!Object.hasOwn(assets, name)) assets[name] = add(read(path.join(attachments, name)));
      }
    }
    if (o.notes) {
      const file = notePath(o.notes, o.request.snapshot.profiles[sessions.length].id);
      if (fs.existsSync(file)) {
        checkedParent(file);
        const data = read(file, 2 * MB);
        if (data.length) {
          s.note = add(data);
          sources.push([file, sha(data)]);
        }
      }
    }
    sessions.push({ ...s, assets, archive: add(archive), native: add(b) });
  }
  fail(new Set(sessions.map((s) => s.id)).size === rows.length, "Two Captains share a session.");
  if (o.checkOnly)
    return {
      rows: report({ request: o.request, sessions }),
      project: o.includeProject ? projectInfo(o.request.root) : null,
    };
  return transaction((created) => {
    const project = o.includeProject
      ? packProject(o.request.root, o.file + ".project", created)
      : undefined;
    const current = sourceRows(o);
    fail(
      current.every(
        (s, i) =>
          s.stamp === rows[i].stamp && s.id === rows[i].id && s.archive.equals(rows[i].archive),
      ) && sources.every(([f, h]) => sha(read(f)) === h),
      "Team changed. Export again when idle.",
    );
    const manifest = {
      version: 2,
      project,
      request: o.request,
      sessions,
      parts,
      created: new Date().toISOString(),
    };
    const bytes = pack(o.password, manifest, entries);
    fail(bytes.length <= 512 * MB, "Compressed package exceeds 512 MiB.");
    writeNew(o.file, bytes, created);
    const check = unpack(o.file, o.password);
    for (const get of check.entries) get();
    if (project) restoreProject(project, o.file + ".project");
    return report(manifest);
  });
}
function report(m) {
  return m.sessions.map((s, i) => ({
    name: m.request.snapshot.profiles[i].name,
    provider: s.driver,
    messages: s.count,
    continuity: s.continuity,
    model: s.model.model,
    projectFiles: m.project?.files ?? 0,
    projectBytes: m.project?.bytes ?? 0,
    captainNote: s.note !== undefined,
    missingAttachments: Object.values(s.assets).filter((x) => x === null).length,
  }));
}
function checkedParent(file) {
  for (let f = path.dirname(file); path.dirname(f) !== f; f = path.dirname(f)) {
    if (fs.existsSync(f))
      fail(!fs.lstatSync(f).isSymbolicLink(), "Linked destination folders are unsupported.");
  }
}
function moved(value, from, to) {
  if (!value || from === to) return value;
  // Only literal absolute project prefixes. Preserve suffixes and lookalike folders.
  let text = value;
  for (const [a, b] of [
    [from, to],
    [from.replaceAll("\\", "/"), to.replaceAll("\\", "/")],
  ]) {
    const parts = text.split(a);
    text = parts.shift();
    for (const p of parts) text += (!p || /^[\\/\s"'`),;\]]/.test(p) ? b : a) + p;
    if (!from.includes("\\")) break;
  }
  return text;
}
function assertEmpty(db, projectId, ids) {
  fail(
    !db.prepare("SELECT 1 FROM " + prefix + "threads WHERE project_id=?").get(projectId),
    "Use a new empty T3 project. Existing threads are protected.",
  );
  for (const id of ids)
    fail(
      !db
        .prepare(
          "SELECT 1 FROM " +
            prefix +
            "provider_threads WHERE lower(json_extract(payload_json,'$.nativeThreadRef.nativeId'))=lower(?)",
        )
        .get(id),
      "Native session is already bound in T3.",
    );
}
export function importTeam(o) {
  const { m, entries } = unpack(o.file, o.password);
  fail(!m.version || m.version === 2, "Incompatible package version.");
  checkedParent(path.join(o.project, "result"));
  const target = fs.realpathSync(o.project);
  const ids = m.sessions.map((s) => (o.returnCopy ? randomUUID() : s.id));
  if (m.project) restoreProject(m.project, o.file + ".project", target);

  fail(
    fs.statSync(target).isDirectory() && target.length <= 200,
    "Choose a local project path up to 200 characters.",
  );
  const dest = dbRead(o.db, (db) => {
    const projects = db
      .prepare("SELECT project_id,workspace_root FROM projection_projects WHERE deleted_at IS NULL")
      .all()
      .filter((p) => same(p.workspace_root, target));
    fail(projects.length === 1, "Add the destination folder as a new T3 project first.");
    const project = projects[0];
    assertEmpty(db, project.project_id, ids);
    return project;
  });
  const list = candidates(o),
    now = new Date().toISOString().slice(0, 19);
  const receipt = {
    format: "captain-receipt-1",
    request: m.request,
    target: dest.workspace_root,
    projectId: dest.project_id,
    sessions: [],
  };
  const source = m.request.root;
  const plans = m.sessions.map((s, i) => {
    const id = ids[i],
      profile = receipt.request.snapshot.profiles[i];
    profile.notes = moved(profile.notes, source, dest.workspace_root);
    fail(!matches(list, s.driver, id).length, "Existing session protected. No overwrite.");
    const file =
      s.driver === "claudeAgent"
        ? path.join(o.claude, "projects", target.replace(/[^a-z0-9]/gi, "-"), id + ".jsonl")
        : path.join(
            o.codex,
            "sessions",
            ...now.slice(0, 10).split("-"),
            "rollout-" + now.replaceAll(":", "-") + "-" + id + ".jsonl",
          );
    checkedParent(file);
    const bytes = () => transcript(entries[s.native](), s, m.request.root, dest.workspace_root, id);
    const rewritten = bytes();
    transcript(rewritten, { driver: s.driver, id }, dest.workspace_root, dest.workspace_root);
    const original = entries[s.native]().toString("utf8"),
      updated = rewritten.toString("utf8");
    const messages = (data) => {
      const h = createHash("sha256");
      for (const line of data.split("\n")) {
        if (!line.trim()) continue;
        const r = JSON.parse(line);
        if (r.message || r.type === "response_item")
          h.update(JSON.stringify(r.message ?? r.payload) + "\n");
      }
      return h.digest("hex");
    };
    fail(messages(original) === messages(updated), "Conversation content changed.");

    entries[s.archive]();
    receipt.sessions.push({
      driver: s.driver,
      id,
      originalId: s.id,
      verified: true,
      originalPathMentions:
        source === target ? 0 : updated.split(JSON.stringify(source).slice(1, -1)).length - 1,
      model: s.model,
      count: s.count,
      baseline: s.continuity?.startsWith("CAPTAIN-BEFORE") ? s.continuity : undefined,
    });
    return { file, bytes };
  });
  for (const [i, s] of m.sessions.entries()) {
    if (s.note === undefined) continue;
    fail(o.notes, "Select a destination for Captain notes.");
    const file = notePath(o.notes, "import:" + s.driver + ":" + ids[i]);
    checkedParent(file);
    fail(!fs.existsSync(file), "Destination Captain notes already exist.");
    plans.push({
      file,
      bytes: () =>
        Buffer.from(moved(entries[s.note]().toString("utf8"), source, dest.workspace_root)),
    });
  }
  for (const get of entries) get();
  checkedParent(o.receipt);
  fail(!fs.existsSync(o.receipt), "Choose a new receipt filename.");
  if (o.apply)
    transaction((created) => {
      if (m.project) restoreProject(m.project, o.file + ".project", target, created);
      dbRead(o.db, (db) => assertEmpty(db, dest.project_id, ids));
      for (const plan of plans) {
        fs.mkdirSync(path.dirname(plan.file), { recursive: true, mode: 0o700 });
        writeNew(plan.file, plan.bytes(), created);
      }
      writeNew(o.receipt, Buffer.from(JSON.stringify(receipt)), created);
      if (o.onStage) {
        const records = created.map((f) => [f, digestFile(f)]);
        function verify() {
          for (const [file, hash] of records) {
            checkedParent(file);
            fail(digestFile(file) === hash, "Staged file changed. Operation refused.");
          }
        }
        o.onStage({
          receipt,
          verify,
          undo() {
            verify();
            dbRead(o.db, (db) => assertEmpty(db, dest.project_id, ids));
            for (const [file] of records.slice().reverse()) {
              fs.unlinkSync(file);
            }
            if (m.project)
              for (const [file] of records) {
                const rel = path.relative(target, file);
                if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
                for (let d = path.dirname(file); d !== target; d = path.dirname(d)) {
                  try {
                    fs.rmdirSync(d);
                  } catch {
                    break;
                  }
                }
              }
          },
        });
      }
    });
  return report(m);
}
export function extractHistory(o) {
  const { m, entries } = unpack(o.file, o.password);
  fs.mkdirSync(o.folder, { mode: 0o700 });
  return transaction((created) =>
    m.sessions.map((s, i) => {
      const base = path.join(o.folder, String(i + 1));
      if (s.note !== undefined) writeNew(base + "-CAPTAIN.md", entries[s.note](), created);
      writeNew(base + "-messages.jsonl", entries[s.archive](), created);
      for (const [name, index] of Object.entries(s.assets)) {
        if (index === null) continue;
        fail(/^[\w-]+\.[a-z0-9]{1,10}$/i.test(name), "Invalid attachment.");
        writeNew(base + "-" + name + ".bin", entries[index](), created);
      }
      return report(m)[i];
    }),
  );
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const args = JSON.parse(fs.readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
    const opts = {
      ...args,
      db: path.join(
        process.env.T3CODE_HOME || path.join(os.homedir(), ".t3"),
        "userdata",
        "statev2.sqlite",
      ),
      notes: path.join(os.homedir(), ".t3-captains"),
      claude: process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"),
      codex: process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
    };
    let out;
    if (args.action === "export" || args.action === "check") {
      opts.checkOnly = args.action === "check";
      opts.request = JSON.parse(read(args.selection, 3 * MB));
      out = exportTeam(opts);
    } else if (args.action === "history") out = extractHistory(opts);
    else if (args.action === "import") out = importTeam(opts);
    else throw Error("Unknown action.");
    console.log(JSON.stringify(out));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
