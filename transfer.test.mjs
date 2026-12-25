import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fs from "node:fs";
import { exportTeam, importTeam, extractHistory } from "./transfer.mjs";
const schema = "orchestration_v2_projection_";
function fixture(t) {
  const base = fs.mkdtempSync(join(tmpdir(), "captains-lab-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const file = join(base, "transfer.captains"),
    password = "long synthetic marker";
  const home = (side) => {
    const dir = join(base, side),
      project = join(dir, "Game"),
      db = join(dir, "statev2.sqlite");
    fs.mkdirSync(project, { recursive: true });
    const conn = new DatabaseSync(db);
    conn.exec(
      "CREATE TABLE projection_projects (project_id,workspace_root,deleted_at);" +
        "CREATE TABLE " +
        schema +
        "threads(thread_id,project_id,payload_json,active_provider_thread_id,deleted_at,archived_at);" +
        "CREATE TABLE " +
        schema +
        "provider_threads(provider_thread_id,thread_id,payload_json);" +
        "CREATE TABLE " +
        schema +
        "messages(thread_id,message_id,created_at,payload_json);" +
        "CREATE TABLE " +
        schema +
        "runs(thread_id,ordinal,status);",
    );
    conn.prepare("INSERT INTO projection_projects VALUES (?,?,NULL)").run(side, project);
    conn.close();
    return {
      db,
      project,
      file,
      password,
      claude: join(dir, ".claude"),
      codex: join(dir, ".codex"),
      receipt: join(dir, "one.captain-receipt"),
    };
  };
  const a = home("a"),
    b = home("b"),
    ids = [randomUUID(), randomUUID()],
    paths = [];
  const db = new DatabaseSync(a.db);
  const request = {
    format: "captain-request-1",
    root: a.project,
    keys: ["1", "2"],
    snapshot: { format: "captains-local-v1", team: '["laptop","a"]', profiles: [] },
  };
  fs.mkdirSync(join(base, "a", "attachments"));
  fs.writeFileSync(join(base, "a", "attachments", "marker.png"), "my screenshot");
  for (const [i, driver] of ["claudeAgent", "codex"].entries()) {
    const id = ids[i],
      tid = "captain:" + i;
    request.snapshot.profiles.push({
      environmentId: "laptop",
      projectId: "a",
      id: tid,
      name: "Tester " + i,
    });
    const modelSelection = { instanceId: driver, model: i ? "astra" : "opus" };
    db.prepare("INSERT INTO " + schema + "threads VALUES (?,?,?,?,NULL,NULL)").run(
      tid,
      "a",
      JSON.stringify({ group: { id: "captain-captain-" + i }, modelSelection, updatedAt: "test" }),
      id,
    );
    db.prepare("INSERT INTO " + schema + "provider_threads VALUES (?,?,?)").run(
      id,
      tid,
      JSON.stringify({
        driver,
        providerInstanceId: driver,
        nativeThreadRef: { nativeId: id, strength: "strong" },
      }),
    );
    db.prepare("INSERT INTO " + schema + "runs VALUES (?,1,?)").run(tid, "completed");
    for (let n = 0; n < 245; n++)
      db.prepare("INSERT INTO " + schema + "messages VALUES (?,?,?,?)").run(
        tid,
        n,
        n,
        JSON.stringify({ text: "saved " + n, attachments: n ? [] : [{ id: "marker" }] }),
      );
    const root = i
      ? join(a.codex, "sessions", "2026", "12", "25")
      : join(a.claude, "projects", "old");
    fs.mkdirSync(root, { recursive: true });
    const native = join(root, (i ? "rollout-2026-12-25T10-10-10-" : "") + id + ".jsonl");
    const lines = i
      ? [
          {
            type: "session_meta",
            payload: { id, cwd: a.project, runtime_workspace_roots: [a.project] },
          },
          {
            type: "event_msg",
            payload: {
              type: "thread_settings_applied",
              thread_id: id,
              thread_settings: { cwd: a.project, runtime_workspace_roots: [a.project] },
            },
          },
        ]
      : [];
    for (const role of ["user", "assistant"]) {
      const message = { role, type: "message", content: "PRIVATE" + role + " " + a.project };
      lines.push(
        i
          ? {
              type: "response_item",
              payload: {
                ...message,
                content: [
                  { type: role === "user" ? "input_text" : "output_text", text: message.content },
                ],
              },
            }
          : { sessionId: id, cwd: a.project, type: role, message },
      );
    }
    fs.writeFileSync(native, lines.map((r) => JSON.stringify(r)).join("\n") + "\n");
    paths.push(native);
  }
  db.close();
  return { base, a: { ...a, request }, b, paths, ids };
}
function exec(db, sql) {
  const c = new DatabaseSync(db);
  try {
    c.exec(sql);
  } finally {
    c.close();
  }
}
test("two providers, fresh paths, preview is read only, archive retains all 245 messages and attachments", (t) => {
  const { base, a, b, ids, paths } = fixture(t);
  const before = [a.db, ...paths, b.db].map((p) => fs.readFileSync(p));
  assert.equal(exportTeam(a).length, 2);
  assert.ok(!fs.readFileSync(a.file).includes("PRIVATE"));
  assert.throws(() => exportTeam(a), /EEXIST/);
  assert.equal(importTeam(b)[0].messages, 245);
  assert.ok(!fs.existsSync(b.claude) && !fs.existsSync(b.receipt));
  importTeam({ ...b, apply: true });
  assert.deepEqual(
    JSON.parse(fs.readFileSync(b.receipt)).sessions.map((s) => s.id),
    ids,
  );
  for (const dir of [b.claude, b.codex]) {
    const f = fs.readdirSync(dir, { recursive: true }).find((f) => f.endsWith(".jsonl"));
    const text = fs.readFileSync(join(dir, f), "utf8");
    if (dir === b.codex) {
      const rows = text
        .trim()
        .split("\n")
        .map((x) => JSON.parse(x));
      assert.equal(rows[1].payload.thread_settings.cwd, b.project);
      assert.deepEqual(rows[1].payload.thread_settings.runtime_workspace_roots, [b.project]);
      assert.deepEqual(rows[0].payload.runtime_workspace_roots, [b.project]);
      assert.equal(rows[2].payload.content[0].text, "PRIVATEuser " + a.project);
    }
    assert.ok(
      text.includes(JSON.stringify(b.project)) &&
        text.includes("PRIVATEassistant") &&
        text.includes("PRIVATEuser"),
    );
  }
  assert.deepEqual(
    [a.db, ...paths, b.db].map((p) => fs.readFileSync(p)),
    before,
  );
  assert.throws(() => importTeam({ ...b, apply: true }), /protected/);
  const folder = join(base, "history");
  extractHistory({ ...b, folder });
  assert.equal(
    fs.readFileSync(join(folder, "1-messages.jsonl"), "utf8").trim().split("\n").length,
    245,
  );
  assert.equal(fs.readFileSync(join(folder, "1-marker.png.bin"), "utf8"), "my screenshot");
});
test("wrong passphrase and tampering write nothing", (t) => {
  const { a, b } = fixture(t);
  exportTeam(a);
  assert.throws(() => importTeam({ ...b, apply: true, password: "not the right key" }), /damaged/);
  const bytes = fs.readFileSync(a.file);
  bytes[55] ^= 1;
  fs.writeFileSync(a.file, bytes);
  assert.throws(() => importTeam({ ...b, apply: true }), /damaged/);
  assert.ok(!fs.existsSync(b.claude));
});
test("protect running developers, missing files, duplicate selection and foreign project", (t) => {
  const { a, paths } = fixture(t);
  const p = a.request.snapshot.profiles;
  p.push(p[0]);
  a.request.keys.push("dup");
  assert.throws(() => exportTeam(a), /duplicate/);
  p.pop();
  a.request.keys.pop();
  assert.throws(() => exportTeam({ ...a, request: { ...a.request, root: a.claude } }), /project/);
  exec(a.db, "UPDATE " + schema + "runs SET status='running'");
  assert.throws(() => exportTeam(a), /pause/);
  exec(a.db, "UPDATE " + schema + "runs SET status='completed'");
  fs.unlinkSync(paths[1]);
  assert.throws(() => exportTeam(a), /Missing/);
  assert.ok(!fs.existsSync(a.file));
});
test("refuse occupied project and second-provider collision before writing the first", (t) => {
  const { a, b, paths } = fixture(t);
  exportTeam(a);
  exec(b.db, "INSERT INTO " + schema + "threads VALUES ('real','b','{}',NULL,NULL,NULL)");
  assert.throws(() => importTeam({ ...b, apply: true }), /empty/);
  exec(b.db, "DELETE FROM " + schema + "threads");
  fs.cpSync(a.codex, b.codex, { recursive: true });
  assert.throws(() => importTeam({ ...b, apply: true }), /protected/);
  assert.ok(!fs.existsSync(b.claude));
  assert.ok(fs.existsSync(paths[0]));
});
test("rollback on a late receipt failure", (t) => {
  const { a, b } = fixture(t);
  exportTeam(a);
  assert.throws(
    () => importTeam({ ...b, apply: true, receipt: join(b.project, "missing", "receipt") }),
    /ENOENT/,
  );
  for (const root of [b.claude, b.codex])
    assert.equal(
      fs.readdirSync(root, { recursive: true }).some((p) => p.endsWith(".jsonl")),
      false,
    );
});
test("dependent histories do not silently become partial restores", (t) => {
  const { a, paths } = fixture(t);
  const lines = fs.readFileSync(paths[1], "utf8").trimEnd().split("\n");
  const first = JSON.parse(lines[0]);
  first.payload.history_base = { end_byte_offset: 120 };
  lines[0] = JSON.stringify(first);
  fs.writeFileSync(paths[1], lines.join("\n") + "\n");
  assert.throws(() => exportTeam(a), /dependent/);
  assert.ok(!fs.existsSync(a.file));
});
test("private Captain notes follow the new ID and never overwrite an existing note", (t) => {
  const { a, b, base, ids } = fixture(t);
  a.notes = join(base, "source-notes");
  b.notes = join(base, "destination-notes");
  const old = join(a.notes, "captain-captain-0");
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(join(old, "CAPTAIN.md"), "remember this");
  exportTeam(a);
  const dest = join(b.notes, "captain-import-claudeAgent-" + ids[0], "CAPTAIN.md");
  importTeam(b);
  assert.ok(!fs.existsSync(dest));
  fs.mkdirSync(join(dest, ".."), { recursive: true });
  fs.writeFileSync(dest, "preserve");
  assert.throws(() => importTeam({ ...b, apply: true }), /notes/);
  assert.equal(fs.readFileSync(dest, "utf8"), "preserve");
  assert.ok(!fs.existsSync(b.claude));
  b.notes = join(base, "other-notes");
  importTeam({ ...b, apply: true });
  assert.equal(
    fs.readFileSync(join(b.notes, "captain-import-claudeAgent-" + ids[0], "CAPTAIN.md"), "utf8"),
    "remember this",
  );
});
