import {
  existsSync,
  readFileSync,
  writeFileSync,
  cpSync,
  mkdirSync,
  renameSync,
  readdirSync,
  rmSync,
  lstatSync,
  mkdtempSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
const repo = dirname(fileURLToPath(import.meta.url));
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const hash = (data) => createHash("sha256").update(data).digest("hex");
function files(dir) {
  return readdirSync(dir, { recursive: true })
    .sort()
    .flatMap((name) => {
      const path = join(dir, name),
        st = lstatSync(path);
      if (st.isSymbolicLink()) throw Error("Unexpected link: " + path);
      return st.isFile() ? [[name, hash(readFileSync(path))]] : [];
    });
}
export function digest(dir) {
  const html = readFileSync(join(dir, "index.html"), "utf8");
  const scripts = Array.from(
    html.matchAll(/<script[^>]+src=["']([^"']+)/g),
    (m) => m[1],
  );
  if (
    !scripts.length ||
    scripts.some(
      (src) =>
        src.includes("..") ||
        src.includes(":") ||
        !existsSync(join(dir, src.split("?")[0])),
    )
  )
    throw Error("Missing local frontend script");
  return hash(JSON.stringify(files(dir)));
}
export function manager(root) {
  mkdirSync(root, { recursive: true });
  const active = join(root, "active"),
    releases = join(root, "releases"),
    state = join(root, "state.json");
  mkdirSync(releases, { recursive: true });
  const read = () =>
    existsSync(state)
      ? json(state)
      : { current: null, previous: [], pending: null };
  function save(s) {
    const temp = state + ".tmp";
    writeFileSync(temp, JSON.stringify(s));
    renameSync(temp, state);
  }
  const dir = (id) => {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("Bad release ID");
    return join(releases, id);
  };
  function verify(id) {
    const folder = dir(id),
      m = json(join(folder, "release.json"));
    if (digest(join(folder, "web")) !== m.hash) throw Error("Damaged build");
    return m;
  }
  function stage(web, version, source) {
    const id = randomUUID(),
      folder = dir(id);
    mkdirSync(folder);
    const fingerprint = digest(web);
    cpSync(web, join(folder, "web"), { recursive: true });
    writeFileSync(
      join(folder, "release.json"),
      JSON.stringify({ version, source, hash: fingerprint }),
    );
    verify(id);
    const s = read();
    save({ ...s, pending: id });
    if (s.pending) rmSync(dir(s.pending), { recursive: true, force: true });
  }
  function activate(version, rollback = false) {
    const s = read(),
      id = rollback ? s.previous[0] : s.pending;
    if (!id) throw Error(rollback ? "No earlier release" : "No staged release");
    const next = verify(id);
    if (!rollback && next.version !== version)
      throw Error("T3 version changed. Stage again.");
    if (
      existsSync(active) &&
      (!s.current || digest(active) !== verify(s.current).hash)
    )
      throw Error("Active directory changed. Inspect before replacing it.");
    const temp = join(root, "new-" + randomUUID()),
      old = join(root, "old-" + randomUUID());
    cpSync(join(dir(id), "web"), temp, { recursive: true });
    if (digest(temp) !== next.hash) throw Error("Copy verification failed");
    const history = rollback
      ? s.previous.slice(1)
      : [s.current, ...s.previous].filter(Boolean);
    const expired = history.slice(3);
    if (existsSync(active)) renameSync(active, old);
    try {
      renameSync(temp, active);
      save({
        current: id,
        previous: history.slice(0, 3),
        pending: rollback ? s.current : null,
      });
    } catch (e) {
      if (existsSync(active)) renameSync(active, temp);
      if (existsSync(old)) renameSync(old, active);
      throw e;
    }
    if (existsSync(old)) rmSync(old, { recursive: true, force: true });
    for (const stale of [
      ...expired,
      ...(rollback && s.pending ? [s.pending] : []),
    ])
      rmSync(dir(stale), { recursive: true, force: true });
    console.log(
      "Frontend for T3 " +
        next.version +
        " ready. View > Use Custom Frontend > " +
        active,
    );
  }
  return { read, stage, activate, verify };
}
function run(action, version) {
  const root = join(process.env.LOCALAPPDATA, "Stoffe101-Captains");
  const mgr = manager(root);
  const lock = join(root, "busy");
  mkdirSync(lock);
  try {
    if (action === "Rollback") return mgr.activate("", true);
    if (!/^\d+\.\d+\.\d+(?:-nightly\.\d+\.\d+)?$/.test(version))
      throw Error("Specify exact T3 version");
    if (action === "Activate") {
      const id = mgr.read().pending;
      if (
        id &&
        mgr.verify(id).source !== hash(JSON.stringify(files(join(repo, "src"))))
      )
        throw Error("Source changed. Stage again.");
      return mgr.activate(version);
    }
    const git = (cwd, ...args) =>
      execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    const remote = "https://github.com/Stoffe101/captains.git";
    const source = hash(JSON.stringify(files(join(repo, "src"))));
    const s = mgr.read();
    const active = s.current && mgr.verify(s.current),
      pending = s.pending && mgr.verify(s.pending);
    const matches = (m) => m && m.version === version && m.source === source;
    const report = {
      checked: new Date().toISOString(),
      version,
      active,
      pending,
      needsBuild: !matches(active) && !matches(pending),
    };
    if (action === "Check" || action === "Daily") {
      try {
        report.forkHead = git(
          repo,
          "ls-remote",
          remote,
          "refs/heads/main",
        ).split(/\s/)[0];
        report.checkout = git(repo, "rev-parse", "HEAD");
        report.forkUpdate = report.forkHead !== report.checkout;
      } catch {
        report.forkStatus = "unavailable";
      }
      writeFileSync(join(root, "check.json"), JSON.stringify(report, null, 2));
      console.log(report);
      if (action === "Check" || !report.needsBuild) return;
    }
    if (action === "Install" && matches(active))
      return console.log("Already installed: " + join(root, "active"));
    if (!matches(pending)) {
      execFileSync(
        process.execPath,
        ["--test", "promotion.test.mjs", "features.test.mjs", "transfer.test.mjs"],
        { cwd: repo, stdio: "inherit" },
      );
      const scratch = mkdtempSync(join(root, "stage-"));
      try {
        const checkout = join(scratch, "t3");
        git(
          repo,
          "-c",
          "core.autocrlf=false",
          "clone",
          "--quiet",
          "--depth",
          "1",
          "--branch",
          "v" + version,
          "https://github.com/pingdotgg/t3code.git",
          checkout,
        );
        const patches = join(repo, "src", "patches");
        const patch = [
          ...new Set([
            version + ".patch",
            ...readdirSync(patches).filter((p) => p.endsWith(".patch")),
          ]),
        ].find((p) => {
          try {
            git(checkout, "apply", "--check", join(patches, p));
            return true;
          } catch {
            return false;
          }
        });
        if (!patch)
          throw Error("No matching patch. Current frontend retained.");
        git(checkout, "apply", join(patches, patch));
        execFileSync(process.execPath, [join(repo, "src/integrate.mjs")], { cwd: checkout });
        cpSync(
          join(repo, "src", "captains"),
          join(checkout, "apps/web/src/components/captains"),
          { recursive: true },
        );
        const pm = json(join(checkout, "package.json")).packageManager;
        if (!/^pnpm@\d+\.\d+\.\d+$/.test(pm))
          throw Error("Unsupported package manager " + pm);
        const tools = join(root, "tools", pm);
        const cli = join(
          tools,
          "node_modules/pnpm/bin",
          pm.startsWith("pnpm@12.") ? "pnpm.mjs" : "pnpm.cjs",
        );
        const node = (cwd, ...args) =>
          execFileSync(process.execPath, args, {
            cwd,
            stdio: "inherit",
            env: {
              RAYON_NUM_THREADS: "2",
              ...process.env,
              T3CODE_WEB_SOURCEMAP: "0",
            },
          });
        if (!existsSync(cli))
          node(
            root,
            process.env.CAPTAINS_NPM,
            "install",
            "--prefix",
            tools,
            "--no-audit",
            "--ignore-scripts",
            pm,
          );
        node(
          checkout,
          cli,
          "install",
          "--frozen-lockfile",
          "--filter",
          "@t3tools/web...",
        );
        const web = join(checkout, "apps/web");
        node(web, join(web, "node_modules/vite-plus/bin/vp"), "build");
        mgr.stage(join(web, "dist"), version, source);
      } finally {
        rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
      }
    }
    if (action === "Install") mgr.activate(version);
    else console.log("Build staged. Run Activate with T3 closed.");
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  run(...process.argv.slice(2));
