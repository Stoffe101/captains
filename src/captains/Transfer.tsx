import { MoveDesk, continuityKey } from "./MoveDesk";
import { exchange, parseLink } from "./transferWire";
import type { Runner } from "./TeamControls";
import { useRef, useState } from "react";
import { Download, Upload, ArrowRightLeft } from "lucide-react";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../../connection/runtime";
import { ModelSelection, WS_METHODS } from "@t3tools/contracts";
import * as S from "effect/Schema";
import { Button } from "../ui/button";
import { readThreadShells, useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { agentSessionImport } from "../../state/agentSessions";
import { type Captain, isOwnRow, threadKeyOf } from "./captains.logic";
import { identity, teamId, parseBackup, type Snapshot } from "./teams";
import { eligible } from "./studioLogic";
import type { useCaptainActions } from "./useCaptainActions";

// T3 caches onboarding candidates. Refresh before import so recently copied sessions are visible.
const rescan = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "captains-transfer:scan",
  tag: WS_METHODS.agentSessionsScan,
});
type Request = { format: "captain-request-1"; root: string; snapshot: Snapshot; keys: string[] };
type Receipt = {
  format: "captain-receipt-1";
  request: Request;
  target: string;
  projectId: string;
  sessions: {
    driver: string;
    id: string;
    model: ModelSelection;
    count: number;
    verified?: boolean;
    originalId?: string;
    originalPathMentions?: number;
    baseline?: string;
  }[];
};
type Props = {
  run?: Runner;
  members: readonly Captain[];
  request: () => Request;
  busy: boolean;
  lock: (b: boolean) => void;
  archiveUnused?: ReturnType<typeof useCaptainActions>["archiveUnused"];
  attach: ReturnType<typeof useCaptainActions>["attachImported"];
  finish: (
    notes: Record<string, string>,
    appearance: NonNullable<Snapshot["appearance"]>,
    team: string,
  ) => void;
};
function parseReceipt(text: string) {
  const r = JSON.parse(text) as Receipt;
  if (
    r.format !== "captain-receipt-1" ||
    r.request?.format !== "captain-request-1" ||
    !Array.isArray(r.sessions) ||
    !r.sessions.length ||
    r.sessions.length > 20 ||
    typeof r.target !== "string" ||
    !r.projectId
  )
    throw Error();
  const b = parseBackup(JSON.stringify(r.request.snapshot));
  if (
    r.sessions.length !== b.profiles.length ||
    !Array.isArray(r.request.keys) ||
    r.request.keys.length !== r.sessions.length ||
    new Set(r.sessions.map((x) => x.id)).size !== r.sessions.length
  )
    throw Error();
  for (const x of r.sessions) {
    x.model = S.decodeUnknownSync(ModelSelection)(x.model);
    if (
      !["claudeAgent", "codex"].includes(x.driver) ||
      x.model.instanceId !== x.driver ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x.id) ||
      !Number.isSafeInteger(x.count)
    )
      throw Error();
  }
  r.request.snapshot = b;
  return r;
}
export function Transfer({
  archiveUnused,
  run,
  members,
  request,
  busy,
  lock,
  attach,
  finish,
}: Props) {
  const env = usePrimaryEnvironmentId(),
    projects = useProjects();
  const scan = useAtomCommand(rescan, { reportFailure: false });
  const importSessions = useAtomCommand(agentSessionImport, { reportFailure: false });
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [notice, setNotice] = useState("");
  const [fresh, record] = useState<Captain["thread"][]>([]);
  const [ticket, setTicket] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ready =
    !!members.length &&
    members.every(
      (c) =>
        c.thread.environmentId === env &&
        teamId(c.thread) === teamId(members[0]!.thread) &&
        !c.thread.worktreePath &&
        eligible(c.thread, "model"),
    );
  const project = projects.find(
    (p) =>
      p.environmentId === env &&
      p.id === receipt?.projectId &&
      p.workspaceRoot === receipt.target &&
      !p.isScratch,
  );
  function download() {
    try {
      const data = request();
      parseBackup(JSON.stringify(data.snapshot));
      if (!ready || !data.root) throw Error();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
      a.download = "Team-" + Date.now() + ".captain-request";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      setNotice(
        "Selection downloaded. Run Captain-Transfer.cmd → E on this PC. Move the encrypted package and any matching .project companion together.",
      );
    } catch {
      setNotice("Select one local team with valid profiles and an available project.");
    }
  }
  async function restore() {
    if (!receipt || !env || !project || busy) return;
    lock(true);
    let attached = 0;
    try {
      if (ticket) {
        const link = parseLink(localStorage.getItem("captains:desktop-pair:1") ?? "");
        const checked = await exchange(link, { version: "0.1.17", action: "verify", ticket });
        if (
          JSON.stringify(parseReceipt(JSON.stringify(checked.receipt))) !== JSON.stringify(receipt)
        )
          throw Error("Receipt changed since preview.");
      }
      const lookup = () =>
        readThreadShells().filter((t) => t.environmentId === env && t.projectId === project.id);
      const ids = receipt.sessions.map((s) => "import:" + s.driver + ":" + s.id);
      if (lookup().some((t) => !ids.includes(t.id)))
        throw Error("Destination contains other threads.");
      if (lookup().length < ids.length) {
        setNotice("Looking for native sessions on this PC…");
        const scanned = await scan({ environmentId: env, input: {} });
        if (scanned._tag !== "Success") throw Error("Session scan failed.");
        const found = scanned.value.candidates.find(
          (x) => x.projectId === project.id && x.path === project.workspaceRoot,
        );
        if (
          !found ||
          found.threadCount !== ids.length ||
          receipt.sessions.some(
            (s) => !found.sources.includes(s.driver as "codex" | "claudeAgent"),
          ) ||
          lookup().some((t) => !ids.includes(t.id))
        )
          throw Error(
            "T3 found a different set of sessions. Check the destination project and provider homes.",
          );
        const startedEmpty = lookup().length === 0;
        const result = await importSessions({
          environmentId: env,
          input: { projectId: project.id, expectedWorkspaceRoot: project.workspaceRoot },
        });
        if (result._tag !== "Success") throw Error("T3 could not import this project.");
        for (let i = 0; i < 60 && lookup().length < ids.length; i++)
          await new Promise((r) => setTimeout(r, 200));
        if (startedEmpty && ticket)
          record(
            lookup().filter((t) => ids.includes(t.id) && !t.latestRun && !t.group && !t.archivedAt),
          );
      }
      const rows = lookup();
      if (rows.some((t) => !ids.includes(t.id)))
        throw Error("Unexpected threads appeared. Check the project.");
      const matches = ids.map((id, i) => {
        const t = rows.find((x) => x.id === id);
        if (
          !t ||
          !isOwnRow(t) ||
          t.worktreePath ||
          t.latestRun ||
          t.runtime?.activeRunId ||
          t.providerInstanceId !== receipt.sessions[i]?.driver
        )
          throw Error("Session missing, moved or already used. No new work was sent.");
        return t;
      });
      const { snapshot: b, keys } = receipt.request;
      const dest = JSON.stringify([env, project.id]);
      const notes: Record<string, string> = {},
        appearance: NonNullable<Snapshot["appearance"]> = { profiles: {}, brands: {} };
      const brand = b.appearance?.brands[b.team];
      if (brand) appearance.brands[dest] = brand;
      for (const [i, t] of matches.entries()) {
        const p = b.profiles[i]!;
        if (!(await attach(t, p, receipt.sessions[i]!.model)))
          throw Error("A thread changed or T3 refused its settings.");
        const custom = b.appearance?.profiles[keys[i]!];
        if (custom) appearance.profiles[threadKeyOf(t)] = custom;
        notes[identity(t)] = p.notes;
        attached++;
      }
      for (const [i, t] of matches.entries()) {
        const baseline = receipt.sessions[i]?.baseline;
        if (typeof baseline === "string")
          try {
            localStorage.setItem(continuityKey(threadKeyOf(t)), baseline.slice(0, 3200));
          } catch {}
      }
      finish(notes, appearance, dest);
      if (ticket) {
        try {
          const link = parseLink(localStorage.getItem("captains:desktop-pair:1") ?? "");
          await exchange(link, { version: "0.1.17", action: "finish", ticket });
        } catch {}
        sessionStorage.removeItem("captains:pending");
        setTicket("");
      }
      setReceipt(null);
      setNotice(
        "Linked " +
          attached +
          " Captains. No prompts sent. Check each model and ask about its last task before resuming.",
      );
    } catch (e) {
      setNotice(
        (e instanceof Error ? e.message : "Import stopped.") +
          " Linked " +
          attached +
          ". Review the project before retrying this receipt.",
      );
    } finally {
      lock(false);
    }
  }
  return (
    <div className="cp-transfer grid gap-2">
      <strong className="flex items-center gap-2">
        <ArrowRightLeft size={15} /> Move a team
      </strong>
      <details hidden={!!ticket}>
        <summary>Manual file transfer</summary>
        <p>
          Export an idle local team. Use Captain-Transfer.cmd on both PCs to encrypt and restore
          sessions. Include eligible files or copy the project separately.
        </p>
        <div className="cp-options">
          <Button type="button" disabled={!ready || busy} onClick={download}>
            <Download size={15} />
            Download selection
          </Button>
          <Button type="button" variant="outline" onClick={() => input.current?.click()}>
            <Upload size={15} />
            Open receipt
          </Button>
        </div>
        {!ready && (
          <small>Export requires one local team with all Captains idle in the main checkout.</small>
        )}
        <small>
          Import opens the local .captain-receipt produced by the helper. Keep both selection and
          receipt private.
        </small>
        <input
          hidden
          ref={input}
          type="file"
          accept=".captain-receipt"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            setReceipt(null);
            setNotice("");
            if (!f) return;
            try {
              if (f.size > 8000000) throw Error();
              setReceipt(parseReceipt(await f.text()));
            } catch {
              setNotice("Invalid receipt. Run the helper on the destination PC first.");
            }
          }}
        />
      </details>
      <MoveDesk
        members={members}
        run={run}
        ready={ready}
        busy={busy}
        lock={lock}
        request={request}
        destinations={projects
          .filter((p) => p.environmentId === env && !p.isScratch)
          .map((p) => ({ name: p.title, path: p.workspaceRoot }))}
        onReceipt={(v) => {
          setNotice("");
          setReceipt(v ? parseReceipt(JSON.stringify(v)) : null);
        }}
        staged={!!receipt}
        ticket={ticket}
        setTicket={setTicket}
      />
      {!ready && !receipt && (
        <small>
          For export, choose one local team with all Captains idle in the main checkout.
        </small>
      )}
      {receipt && (
        <div className="grid gap-2">
          <b>{receipt.target}</b>
          {receipt.sessions.map((s, i) => (
            <div key={s.id}>
              {receipt.request.snapshot.profiles[i]?.name}
              <small className="block">
                {s.model.model} · {s.count} archived messages
                {s.verified && (
                  <span className="block">
                    Conversation verified ·{" "}
                    {s.originalId === s.id ? "original session" : "return copy"}
                  </span>
                )}
                {!!s.originalPathMentions && (
                  <span className="block">
                    Prior path still mentioned in history · {s.originalPathMentions}
                  </span>
                )}
              </small>
            </div>
          ))}
          <p>
            {project
              ? "T3 imports recent sessions for this entire folder with its default import permissions (usually full access). Only the listed new threads receive profiles and model settings. Use a dedicated fresh checkout."
              : "Open the matching new project on its local desktop."}
          </p>
          <div className="cp-options">
            <Button type="button" disabled={!project || busy} onClick={restore}>
              Import and link {receipt.sessions.length}
            </Button>
            {!ticket && (
              <Button type="button" variant="outline" onClick={() => setReceipt(null)}>
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}
      {fresh.length > 0 && archiveUnused && (
        <details>
          <summary>Undo new T3 imports</summary>
          <p>
            Archive only these newly created, unused threads. The project and native sessions stay
            on disk. Threads with work are protected.
          </p>
          <p>{fresh.map((t) => t.title).join(" · ")}</p>
          <Button
            variant="outline"
            disabled={busy}
            onClick={async () => {
              lock(true);
              let n = 0;
              try {
                for (const t of fresh) {
                  if (!(await archiveUnused(t))) break;
                  n++;
                }
              } finally {
                record(fresh.slice(n));
                setNotice("Archived " + n + " new threads. Check the destination before retrying.");
                lock(false);
              }
            }}
          >
            Archive {fresh.length} unused imports
          </Button>
        </details>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
