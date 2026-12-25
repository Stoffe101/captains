import { useState, useRef } from "react";
import { APP_VERSION } from "../../branding";
import { Button } from "../ui/button";
import { type Link, parseLink, exchange, type ResponseData } from "./transferWire";
import type { Runner } from "./TeamControls";
import { type Captain, threadKeyOf } from "./captains.logic";

const pairing = "captains:desktop-pair:1";
function paired() {
  try {
    return parseLink(localStorage.getItem(pairing) ?? "");
  } catch {
    return null;
  }
}
const bytes = (n: number) => (n / 1048576).toFixed(1) + " MiB";
export function continuityKey(key: string) {
  return "captains:continuity:1:" + key;
}
export function continuityPrompt(mode: "BEFORE" | "AFTER") {
  return (
    "Read-only continuity interview. No tool use, edits, commands, delegation or new work. From your current context alone, begin with CAPTAIN-" +
    mode +
    " on its own line. In under 200 words state your role, project, collaborators, last decision, verified progress, outstanding work, blockers, next step and current directory. Flag uncertainty. Do not copy a previous interview verbatim."
  );
}
type Props = {
  ready: boolean;
  busy: boolean;
  lock: (v: boolean) => void;
  request: () => object;
  members: readonly Captain[];
  run: Runner | undefined;
  destinations: { name: string; path: string }[];
  onReceipt: (r: unknown) => void;
  staged: boolean;
  ticket: string;
  setTicket: (v: string) => void;
};
export function MoveDesk({
  ready,
  busy,
  lock,
  request,
  members,
  run,
  destinations,
  onReceipt,
  staged,
  ticket,
  setTicket,
}: Props) {
  const [link, pair] = useState<Link | null>(paired),
    [mode, choose] = useState<"export" | "import">("export"),
    [includeProject, include] = useState(false),
    [returnCopy, duplicate] = useState(false),
    [project, target] = useState(""),
    [file, select] = useState(""),
    [status, say] = useState(""),
    [result, report] = useState<ResponseData>({}),
    [password, setPassword] = useState(""),
    [confirm, repeat] = useState(""),
    [interview, ask] = useState<"BEFORE" | "AFTER" | null>(null),
    [stamp, setStamp] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const pending = sessionStorage.getItem("captains:pending");
  const exporting = mode === "export";
  const signature = JSON.stringify([
    includeProject,
    members.map((c) => [c.key, c.thread.latestRun, c.thread.title, c.thread.modelSelection]),
  ]);
  function reset() {
    report({});
    setStamp("");
    say("");
    setPassword("");
    repeat("");
    ask(null);
  }
  async function doAction(action: "check" | "export" | "preview" | "stage" | "undo" | "verify") {
    if (!link || busy) return;
    lock(true);
    say("Working locally…");
    try {
      const payload =
        action === "check" || action === "export"
          ? { request: request(), includeProject }
          : action === "preview"
            ? { file, project, returnCopy }
            : {
                ticket: action === "verify" ? pending : action === "undo" ? ticket : result.ticket,
              };
      const data = await exchange(link, { version: APP_VERSION, action, ...payload, password });
      report(data);
      if (action === "check") {
        setStamp(signature);
        say("Preflight passed. Review any missing attachments before exporting.");
      }
      if (action === "export") {
        setPassword("");
        repeat("");
        setStamp("");
        say(
          "Verified. Move " + data.file + (includeProject ? " and its .project companion." : "."),
        );
      }
      if (action === "preview") say("Preview only. No files restored yet.");
      if (action === "stage") {
        setPassword("");
        setTicket(result.ticket!);
        sessionStorage.setItem("captains:pending", result.ticket!);
        say(
          "Staged. Check the destination below before linking. Recovery receipt saved to " +
            data.file,
        );
        onReceipt(data.receipt);
      }
      if (action === "verify") {
        setTicket(pending!);
        onReceipt(data.receipt);
        say("Rechecked the staged files.");
      }
      if (action === "undo") {
        sessionStorage.removeItem("captains:pending");
        reset();
        onReceipt(null);
        setTicket("");
        say("Removed untouched staged files.");
      }
    } catch (e) {
      if (action !== "undo") {
        report({});
        setStamp("");
      }
      say(e instanceof Error ? e.message : "Transfer stopped.");
    } finally {
      lock(false);
    }
  }
  async function send() {
    if (!run || !ready || !interview || busy) return;
    lock(true);
    let n = 0;
    try {
      for (const c of members) {
        if (!(await run(c.thread, "broadcast", continuityPrompt(interview), undefined, [], true)))
          break;
        n++;
      }
    } catch {
    } finally {
      lock(false);
      ask(null);
      reset();
      say(
        "Sent " +
          n +
          " of " +
          members.length +
          ". Wait for replies, then run Check team. Inspect pending replies before retrying.",
      );
    }
  }
  if (!link)
    return (
      <div className="cp-stack">
        <p>
          Pair this PC once for encrypted transfers inside T3. Run Connect-Transfer.cmd, then select
          Windows.captain-link in your Captains-Transfers folder. Keep the link private.
        </p>
        <input
          hidden
          ref={input}
          type="file"
          accept=".captain-link"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              if (f.size > 2048) throw Error();
              const l = parseLink(await f.text());
              localStorage.setItem(pairing, JSON.stringify(l));
              pair(l);
              say("");
            } catch {
              say("Choose a valid Windows.captain-link file.");
            }
          }}
        />
        <Button type="button" onClick={() => input.current?.click()}>
          Pair this PC
        </Button>
        {status && <p role="status">{status}</p>}
      </div>
    );
  return (
    <div className="cp-stack">
      {!staged && (
        <>
          {pending && (
            <Button variant="outline" onClick={() => doAction("verify")}>
              Reopen staged transfer
            </Button>
          )}
          <div className="cp-tabs">
            {(["export", "import"] as const).map((x) => (
              <button
                type="button"
                key={x}
                aria-pressed={mode === x}
                onClick={() => {
                  choose(x);
                  reset();
                }}
              >
                {x === "export" ? "Export team" : "Import team"}
              </button>
            ))}
          </div>
          {exporting ? (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={includeProject}
                  onChange={(e) => {
                    include(e.target.checked);
                    reset();
                  }}
                />{" "}
                Include project files
              </label>
              {includeProject && (
                <small>
                  Includes uncommitted and some ignored files. Review for secrets. Excludes Git
                  metadata and common Unity caches. Restore into an empty folder.
                </small>
              )}
              <Button disabled={!ready || busy} onClick={() => doAction("check")}>
                Check team
              </Button>
              {ready && run && (
                <details>
                  <summary>Optional context interview</summary>
                  <p>
                    This sends a real prompt to each listed Captain using their current permissions
                    and quota. It asks for no tool use. Run before export and again after linking.
                  </p>
                  <p>{members.map((c) => c.thread.title).join(" · ")}</p>
                  <div className="cp-options">
                    <Button variant="outline" onClick={() => ask("BEFORE")}>
                      Before moving
                    </Button>
                    <Button variant="outline" onClick={() => ask("AFTER")}>
                      After moving
                    </Button>
                  </div>
                  {interview && (
                    <>
                      <p>{continuityPrompt(interview)}</p>
                      <Button disabled={busy} onClick={send}>
                        Send to {members.length} idle Captains
                      </Button>
                    </>
                  )}
                </details>
              )}
            </>
          ) : (
            <>
              <label>
                Team package
                <input
                  type="file"
                  accept=".captains"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    select(f ? (window.desktopBridge?.getPathForFile(f) ?? "") : "");
                    reset();
                  }}
                />
              </label>
              <select
                aria-label="Destination project"
                value={project}
                onChange={(e) => {
                  target(e.target.value);
                  reset();
                }}
              >
                <option value="">Choose a new local project</option>
                {destinations.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.name} · {p.path}
                  </option>
                ))}
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={returnCopy}
                  onChange={(e) => {
                    duplicate(e.target.checked);
                    reset();
                  }}
                />{" "}
                Return as a separate copy with new session IDs
              </label>
              <small>
                Use a fresh T3 project. Originals stay separate. A bundled project requires an empty
                folder.
              </small>
            </>
          )}
          {(!exporting || stamp === signature) && (
            <>
              <input
                aria-label="Passphrase"
                type="password"
                autoComplete="new-password"
                value={password}
                placeholder="Passphrase · 12+ characters"
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (!exporting) report({});
                }}
              />
              {exporting ? (
                <>
                  <input
                    type="password"
                    aria-label="Confirm passphrase"
                    autoComplete="new-password"
                    placeholder="Repeat passphrase"
                    value={confirm}
                    onChange={(e) => repeat(e.target.value)}
                  />
                  <Button
                    disabled={busy || !ready || password.length < 12 || password !== confirm}
                    onClick={() => doAction("export")}
                  >
                    Encrypt and export
                  </Button>
                </>
              ) : (
                <Button
                  disabled={busy || password.length < 12 || !file || !project}
                  onClick={() => doAction("preview")}
                >
                  Preview import
                </Button>
              )}
            </>
          )}
        </>
      )}
      {result.project && (
        <details>
          <summary>
            {result.project.files} files · {bytes(result.project.bytes)} · {result.project.omitted}{" "}
            excluded
          </summary>
          {result.project.excluded.join(", ")}
          {result.project.omitted > 40 ? " …" : ""}
        </details>
      )}
      {result.rows?.map((row, i) => {
        const member = exporting ? members[i] : undefined;
        const before = member
          ? localStorage.getItem(continuityKey(threadKeyOf(member.thread)))
          : null;
        return (
          <div key={i} className="cp-health">
            <b>{row.name}</b>
            <small>
              {row.model} · {row.messages} messages
            </small>
            {row.missingAttachments > 0 && (
              <strong>{row.missingAttachments} attachments unavailable</strong>
            )}
            {(before || row.continuity) && (
              <details>
                <summary>Compare context</summary>
                <div className="cp-review">{before ?? "No imported baseline."}</div>
                <div className="cp-review">
                  {row.continuity ?? "No recent interview. Ask after moving and check again."}
                </div>
              </details>
            )}
          </div>
        );
      })}
      {!exporting && !!result.rows?.[0]?.projectFiles && (
        <p>
          {result.rows[0].projectFiles} project files · {bytes(result.rows[0].projectBytes)}
        </p>
      )}
      {result.ticket && !staged && (
        <Button disabled={busy} onClick={() => doAction("stage")}>
          Restore files to {project}
        </Button>
      )}
      {staged && ticket && (
        <Button variant="outline" disabled={busy} onClick={() => doAction("undo")}>
          Undo staged files before linking
        </Button>
      )}
      {status && <p role="status">{status}</p>}
      {!staged && (
        <button
          type="button"
          className="text-xs text-muted-foreground"
          onClick={() => {
            localStorage.removeItem(pairing);
            sessionStorage.removeItem("captains:pending");
            pair(null);
            reset();
          }}
        >
          Forget this PC link
        </button>
      )}
    </div>
  );
}
