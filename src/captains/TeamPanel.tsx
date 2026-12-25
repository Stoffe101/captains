import { Design } from "./Design.tsx";
import { Transfer } from "./Transfer";
import { Download, Upload, Settings2, SquarePen } from "lucide-react";
import { TeamSettings } from "./TeamSettings";
import { TeamControls, type Runner } from "./TeamControls";
import { useStudio } from "./useStudio";
import { useRef, useState } from "react";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

import type { CaptainSidebarProps } from "./CaptainSidebar";
import { captainGroupId, isOwnRow, type Captain } from "./captains.logic";
import { identity, teamId, snapshot, parseBackup, type Snapshot } from "./teams";
import { useSidebarOptions } from "./sidebarOptions";
import type { useCaptainActions } from "./useCaptainActions";

const Notes = Schema.Record(Schema.String, Schema.String);
const empty: typeof Notes.Type = {};
type Props = Pick<CaptainSidebarProps, "threads" | "projectOf"> & {
  run: Runner;
  resetOrder: () => void;
  newChat: () => void;
  captains: readonly Captain[];
  team: string;
  select: (id: string) => void;
  machineOf: (id: Captain["thread"]["environmentId"]) => string | undefined;
  archiveUnused: ReturnType<typeof useCaptainActions>["archiveUnused"];
  attach: ReturnType<typeof useCaptainActions>["attachImported"];
  promote: ReturnType<typeof useCaptainActions>["promote"];
};
export function TeamPanel({
  captains,
  team,
  threads,
  select,
  projectOf,
  machineOf,
  archiveUnused,
  attach,
  promote,
  run,
  resetOrder,
  newChat,
}: Props) {
  const { options, changeOptions } = useSidebarOptions();
  const [notes, setNotes] = useLocalStorage("t3code:captains:notes:v1", empty, Notes);
  const [studio, saveStudio] = useStudio();
  const fileInput = useRef<HTMLInputElement>(null);
  const [tab, go] = useState("Team");
  const members = captains.filter((c) => !team || teamId(c.thread) === team);
  const [open, setOpen] = useState(false);
  const [backup, setBackup] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const teams = new Map(
    captains.map(({ thread: t }) => [
      teamId(t),
      [projectOf(t)?.title ?? "No project", machineOf(t.environmentId)].filter(Boolean).join(" · "),
    ]),
  );
  function download() {
    try {
      const text = JSON.stringify(snapshot(captains, options, team, notes, studio), null, 2);
      parseBackup(text);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      link.download = "captains-" + new Date().toISOString().replaceAll(":", "-") + ".json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      setStatus("Export requested. Check Downloads before closing.");
    } catch {
      setStatus("Could not export. Check the profile data and backup size.");
    }
  }
  const index = new Map((backup ? threads : []).map((t) => [identity(t), t]));
  const plan =
    backup?.profiles.map((p) => {
      const thread = index.get(identity(p));
      const eligible =
        thread &&
        isOwnRow(thread) &&
        (!thread.group || thread.group.id === captainGroupId(thread.id));
      return { p, thread: eligible ? thread : null };
    }) ?? [];
  async function restore() {
    if (!backup || busy) return;
    setBusy(true);
    let done = 0,
      skipped = 0;
    try {
      for (const { thread, p } of plan) {
        if (!thread) {
          skipped++;
          continue;
        }
        const ok = await promote(
          thread,
          {
            name: thread.title,
            role: p.role,
            look: p.look,
            section: p.section,
            tile: p.tile,
          },
          { job: null, machine: "", project: null },
        );
        if (!ok) {
          skipped++;
          continue;
        }
        done++;
      }
      setNotes((current) => ({
        ...current,
        ...Object.fromEntries(backup.profiles.map((p) => [identity(p), p.notes])),
      }));
      if (backup.appearance)
        saveStudio((old) => ({
          ...old,
          profiles: { ...old.profiles, ...backup.appearance?.profiles },
          brands: { ...old.brands, ...backup.appearance?.brands },
        }));
      changeOptions(backup.options);
      select(backup.team);
      setStatus(
        "Restored " +
          done +
          " profiles. Skipped " +
          skipped +
          ". Crew links are listed for manual review.",
      );
      setBackup(null);
    } catch {
      setStatus(
        "Restore interrupted after " + done + " profiles. Check the sidebar before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="captains-team">
      <select aria-label="Captain team" value={team} onChange={(e) => select(e.target.value)}>
        <option value="">All teams</option>
        {[...teams].map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
      <button type="button" title="New chat" aria-label="New chat" onClick={newChat}>
        <SquarePen size={15} />
      </button>
      <button
        title="Team controls, profiles and backups"
        aria-label="Team controls, profiles and backups"
        type="button"
        onClick={() => {
          setStatus("");
          setBackup(null);
          go("Team");
          setOpen(true);
        }}
      >
        <Settings2 size={15} />
      </button>
      <button
        type="button"
        onClick={() => {
          go("Backup");
          setBackup(null);
          setStatus("");
          setOpen(true);
        }}
      >
        Backup
      </button>
      {open ? (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!busy) setOpen(v);
          }}
        >
          <DialogPopup className={tab === "Design" ? "sm:max-w-5xl" : "sm:max-w-lg"}>
            <DialogHeader>
              <DialogTitle>{teams.get(team) ?? "All teams"}</DialogTitle>
              <DialogDescription>
                Manage your existing captains and local settings.
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="cp-dialog grid gap-3 text-sm">
              <div className="cp-tabs">
                {["Team", "Profiles", "Backup", "Design"].map((name) => (
                  <button
                    type="button"
                    key={name}
                    disabled={busy}
                    aria-pressed={tab === name}
                    onClick={() => go(name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              {tab === "Team" ? (
                team ? (
                  <TeamControls key={team} members={members} run={run} busy={busy} lock={setBusy} />
                ) : (
                  <p>Select a specific project in the sidebar before sending team commands.</p>
                )
              ) : tab === "Design" ? (
                team ? (
                  <Design
                    key={team}
                    team={team}
                    members={members}
                    run={run}
                    busy={busy}
                    lock={setBusy}
                  />
                ) : (
                  <p>Select a team to open its local design canvas.</p>
                )
              ) : tab === "Profiles" ? (
                <TeamSettings
                  team={team}
                  members={members}
                  resetOrder={resetOrder}
                  notes={notes}
                  note={(key, text) => setNotes((old) => ({ ...old, [key]: text }))}
                />
              ) : (
                <fieldset disabled={busy} className="grid gap-3">
                  <Transfer
                    run={run}
                    members={members}
                    archiveUnused={archiveUnused}
                    attach={attach}
                    busy={busy}
                    lock={setBusy}
                    request={() => ({
                      format: "captain-request-1",
                      keys: members.map((c) => c.key),
                      root: members[0] ? (projectOf(members[0].thread)?.workspaceRoot ?? "") : "",
                      snapshot: snapshot(
                        members,
                        options,
                        team || teamId(members[0]!.thread),
                        notes,
                        studio,
                      ),
                    })}
                    finish={(incoming, appearance, dest) => {
                      setNotes((old) => ({ ...old, ...incoming }));
                      saveStudio((old) => ({
                        ...old,
                        profiles: { ...old.profiles, ...appearance.profiles },
                        brands: { ...old.brands, ...appearance.brands },
                      }));
                      select(dest);
                    }}
                  />
                  <strong>Profile backup</strong>
                  <p>
                    Export all loaded captains, project marks, portraits, notes, crew references and
                    display settings as plaintext. Excludes chats, credentials and model sessions.
                    Import opens a preview first.
                  </p>
                  <div className="cp-options">
                    <Button type="button" onClick={() => fileInput.current?.click()}>
                      <Upload size={15} /> Import JSON
                    </Button>
                    <Button type="button" variant="outline" onClick={download}>
                      <Download size={15} /> Export JSON · {captains.length}
                    </Button>
                  </div>
                  <input
                    ref={fileInput}
                    hidden
                    type="file"
                    accept=".json"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      setBackup(null);
                      setStatus("");
                      if (!file) return;
                      setBusy(true);
                      try {
                        if (file.size > 8000000) throw Error();
                        setBackup(parseBackup(await file.text()));
                      } catch {
                        setStatus("Invalid, oversized or incompatible file. No changes made.");
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                  {backup ? (
                    <>
                      <p>
                        Restore display settings and notes, regroup matching threads, apply pinning
                        and turn off auto-settle for restored captains. No prompts will be sent.
                        Unavailable or differently grouped threads are skipped.
                      </p>
                      {plan.map(({ p, thread }) => (
                        <details key={identity(p)}>
                          <summary>
                            {thread ? "Restore" : "Skip"} · {p.name} · {p.role}
                          </summary>
                          <p className="break-all">
                            {p.environmentId} / {p.projectId} / {p.id}
                          </p>
                          <p>{p.notes}</p>
                          {p.crew.map((r) => (
                            <p className="break-all" key={identity(r)}>
                              Crew · {index.get(identity(r))?.title ?? identity(r)}
                            </p>
                          ))}
                        </details>
                      ))}
                      <Button type="button" onClick={() => void restore()}>
                        Restore {plan.filter((row) => row.thread).length} matching profiles and
                        settings
                      </Button>
                    </>
                  ) : null}
                  <p role="status">{status}</p>
                </fieldset>
              )}
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : null}
    </div>
  );
}
