// Optional desktop companion. No RPC for commands, arbitrary file I/O or database mutations.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { randomBytes, randomUUID } from "node:crypto";
import { exportTeam, importTeam } from "./transfer.mjs";
import { digestFile } from "./project.mjs";
import { parseLink, openEnvelope, seal } from "./src/captains/transferWire.ts";
function local(p) {
  if (
    typeof p !== "string" ||
    !path.isAbsolute(p) ||
    p.includes("\0") ||
    (process.platform === "win32" && (!/^[a-z]:[\\/]/i.test(p) || p.slice(2).includes(":")))
  )
    throw Error("Choose a local absolute path.");
  return p;
}
export function desktopAction(home, output) {
  const pending = new Map(),
    staged = new Map();
  return (r) => {
    if (r.version !== "0.1.17") throw Error("Desktop transfer currently supports T3 0.1.17.");
    const { action, request, password } = r;
    const unique = () =>
      path.join(output, "Team-" + new Date().toISOString().slice(0, 10) + "-" + randomUUID());
    const purge = () => {
      for (const [id, p] of pending) if (Date.now() > p.deadline) pending.delete(id);
    };
    purge();
    if (action === "check" || action === "export") {
      local(request.root);
      if (
        !fs.lstatSync(request.root).isDirectory() ||
        path.parse(request.root).root === request.root
      )
        throw Error("Choose a project folder.");
      const file = unique() + ".captains";
      const opts = { ...home, request, includeProject: r.includeProject === true, file, password };
      if (action === "check") return exportTeam({ ...opts, checkOnly: true });
      const rows = exportTeam(opts);
      return { file, rows };
    }
    if (action === "preview") {
      const file = local(r.file),
        project = local(r.project);
      if (!file.endsWith(".captains")) throw Error("Select your encrypted .captains file.");
      const receipt = unique() + ".captain-receipt";
      const opts = { ...home, file, project, receipt, returnCopy: r.returnCopy === true };
      const hash = digestFile(file),
        rows = importTeam({ ...opts, password });
      if (hash !== digestFile(file)) throw Error("Package changed during preview.");
      const ticket = randomUUID();
      pending.clear();
      pending.set(ticket, { opts, hash, deadline: Date.now() + 10 * 60 * 1000 });
      return { rows, ticket };
    }
    if (action === "stage") {
      const plan = pending.get(r.ticket);
      if (!plan || plan.hash !== digestFile(plan.opts.file))
        throw Error("Preview expired or file changed. Preview again.");
      pending.delete(r.ticket);
      let stage;
      const rows = importTeam({ ...plan.opts, password, apply: true, onStage: (v) => (stage = v) });
      staged.set(r.ticket, stage);
      return { rows, receipt: stage.receipt, file: plan.opts.receipt };
    }
    if (action === "verify") {
      const stage = staged.get(r.ticket);
      if (!stage) throw Error("Restore session ended. Review the saved receipt.");
      stage.verify();
      return { receipt: stage.receipt };
    }
    if (action === "undo") {
      const undo = staged.get(r.ticket)?.undo;
      if (!undo) throw Error("Undo unavailable. Check your destination.");
      undo();
      staged.delete(r.ticket);
      return {};
    }
    if (action === "finish") {
      staged.delete(r.ticket);
      return {};
    }
    throw Error("Unsupported transfer operation.");
  };
}
export async function connect(home, output, existing) {
  const execute = desktopAction(home, output),
    challenges = new Map();
  const link = existing
    ? parseLink(JSON.stringify(existing))
    : { port: 0, secret: randomBytes(32).toString("hex") };
  const server = http.createServer(async (req, res) => {
    const reject = () => {
      res.writeHead(403);
      res.end();
    };
    const origin = req.headers.origin;
    if (
      req.headers.host !== "127.0.0.1:" + link.port ||
      (origin !== undefined && origin !== "t3code://app")
    )
      return reject();
    res.setHeader("Access-Control-Allow-Origin", "t3code://app");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }
    for (const [id, expires] of challenges) if (expires < Date.now()) challenges.delete(id);
    if (req.method === "GET" && req.url === "/challenge" && challenges.size < 32) {
      const id = randomBytes(24).toString("hex");
      challenges.set(id, Date.now() + 30000);
      return res.end(id);
    }
    const id = req.url.slice(1);
    if (
      req.method !== "POST" ||
      req.headers["content-type"] !== "application/octet-stream" ||
      !challenges.delete(id) ||
      !(Number(req.headers["content-length"]) <= 4 * 1024 ** 2)
    )
      return reject();
    try {
      const parts = [];
      for await (const chunk of req) parts.push(chunk);
      const body = Uint8Array.from(Buffer.concat(parts)).buffer;
      const payload = await openEnvelope(link, "request:" + id, body);
      let result;
      try {
        result = execute(payload);
      } catch (error) {
        result = { error: error.message };
      }
      res.setHeader("Content-Type", "application/octet-stream");
      res.end(await seal(link, "response:" + id, result));
    } catch {
      reject();
    }
  });
  server.maxConnections = 12;
  server.requestTimeout = 30000;
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(link.port, "127.0.0.1", ok);
  });
  link.port = server.address().port;
  return { link, server };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.join(os.homedir(), "Captains-Transfers");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir).isDirectory()) throw Error("Choose an unlinked transfer directory.");
  const config = path.join(dir, "Windows.captain-link");
  const home = {
    db: path.join(
      process.env.T3CODE_HOME || path.join(os.homedir(), ".t3"),
      "userdata",
      "statev2.sqlite",
    ),
    notes: path.join(os.homedir(), ".t3-captains"),
    claude: process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"),
    codex: process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
  };
  const existing = fs.existsSync(config) ? parseLink(fs.readFileSync(config, "utf8")) : null;
  const { link } = await connect(home, dir, existing);
  if (!existing) fs.writeFileSync(config, JSON.stringify(link), { flag: "wx", mode: 0o600 });
  console.log(
    "Ready. In T3 open Backup and pair once with " +
      config +
      ". Keep the file private. Close this window to disconnect.",
  );
}
