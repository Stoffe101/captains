// @vitest-environment jsdom
import { it, expect, vi } from "vite-plus/test";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { ReactNode } from "react";
function render(node: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() => root.render(node));
  return {
    [Symbol.dispose]() {
      flushSync(() => root.unmount());
      container.remove();
    },
    button(name: string) {
      const button = [...container.querySelectorAll("button")].find((b) => b.textContent === name);
      if (!button) throw Error(container.textContent ?? "missing button");
      return { click: () => flushSync(() => button.click()) };
    },
  };
}
import { Design } from "./Design.tsx";
import { Transfer } from "./Transfer";
import { initialLayout, designData, parseDesign } from "./design.ts";
import type { Captain } from "./captains.logic";
import type { ComponentProps } from "react";
import { initial } from "./studioLogic";
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], import: vi.fn() }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "pc", id: "game", workspaceRoot: "C:/Game" }],
  readThreadShells: () => db.rows,
  useThreadVisibleTurnItems: () => [
    { item: { type: "assistant_message", text: designData(initialLayout.slice(0, 2)) } },
  ],
}));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  createEnvironmentRpcCommand: () => "rescan",
}));
vi.mock("../../state/agentSessions", () => ({ agentSessionImport: {} }));
vi.mock("../../state/environments", () => ({ usePrimaryEnvironmentId: () => "pc" }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (tag: unknown) =>
    tag === "rescan"
      ? async () => ({
          _tag: "Success",
          value: {
            candidates: [
              { projectId: "game", path: "C:/Game", sources: ["codex"], threadCount: 1 },
            ],
          },
        })
      : db.import,
}));
vi.mock("./useStudio", () => ({ useStudio: () => [initial] }));
const t = {
  environmentId: "pc",
  projectId: "game",
  id: "one",
  title: "Director",
  archivedAt: null,
  deletedAt: null,
  lineage: { relationshipToParent: null, parentThreadId: null },
  group: { id: "captain-one" },
  runtime: null,
  latestRun: null,
  providerInstanceId: "codex",
};
const c = {
  thread: t,
  key: "p",
  role: "Director",
  workers: [],
  tile: true,
  look: { name: "star", color: "blue" },
  section: null,
} as unknown as Captain;
it("round-trips edits locally and does not send on load", async () => {
  const run = vi.fn();
  using screen = render(
    <Design members={[c]} team="test" busy={false} lock={() => {}} run={run} />,
  );
  await screen.button("+ Object").click();
  expect(parseDesign(localStorage.getItem("captains:design:1:test")!)).toHaveLength(5);
  await screen.button("Undo").click();
  expect(parseDesign(localStorage.getItem("captains:design:1:test")!)).toHaveLength(4);
  expect(parseDesign("```json\n" + designData(initialLayout) + "\n```")).toEqual(initialLayout);
  expect(() => parseDesign(designData([{ ...initialLayout[0]!, color: "url(bad)" }]))).toThrow();
  const select = document.querySelector<HTMLSelectElement>('[aria-label="Design recipient"]')!;
  flushSync(() => {
    select.value = "p";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await screen.button("Load latest layout").click();
  expect(parseDesign(localStorage.getItem("captains:design:1:test")!)).toHaveLength(2);
  await screen.button("Review before sending").click();
  expect(run).not.toHaveBeenCalled();
  await screen.button("Back").click();
  expect(run).not.toHaveBeenCalled();
  localStorage.removeItem("captains:design:1:test");
});
it("requires confirmation, maps only the matching imported thread and preserves its new identity", async () => {
  const attach = vi.fn().mockResolvedValue(true),
    finish = vi.fn();
  const id = "de45a854-1d53-4d3e-baf8-628468729511";
  const incoming = { ...t, id: "import:codex:" + id, group: null };
  const req = {
    format: "captain-request-1",
    root: "C:/old",
    keys: ["p"],
    snapshot: {
      format: "captains-local-v1",
      team: "old",
      options: {
        sort: "recent",
        rows: "full",
        captains: "list",
        motion: true,
        icons: true,
        crews: false,
        hiddenViews: [],
      },
      profiles: [
        {
          ...c,
          environmentId: "old",
          projectId: "old",
          id: "old",
          name: "Director",
          notes: "private",
          crew: [],
        },
      ],
    },
  };
  const receipt = {
    format: "captain-receipt-1",
    request: req,
    target: "C:/Game",
    projectId: "game",
    sessions: [
      { driver: "codex", id, model: { instanceId: "codex", model: "gpt-6.3-astra" }, count: 500 },
    ],
  };
  db.import.mockImplementation(async () => {
    db.rows = [incoming];
    return { _tag: "Success" };
  });
  using screen = render(
    <Transfer
      members={[]}
      busy={false}
      lock={() => {}}
      request={() => req as unknown as ReturnType<ComponentProps<typeof Transfer>["request"]>}
      attach={attach}
      finish={finish}
    />,
  );
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;

  Object.defineProperty(input, "files", {
    value: [{ size: 1024, text: async () => JSON.stringify(receipt) }],
  });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  const button = await vi.waitFor(() => screen.button("Import and link 1"));
  expect(db.import).not.toHaveBeenCalled();
  db.rows = [t];
  await button.click();
  expect(db.import).not.toHaveBeenCalled();
  expect(attach).not.toHaveBeenCalled();
  db.rows = [];
  await button.click();
  await vi.waitFor(() => expect(finish).toHaveBeenCalledOnce());
  expect(attach.mock.calls[0]![0]).toBe(incoming);
  expect(finish.mock.calls[0]![0][JSON.stringify(["pc", "game", incoming.id])]).toBe("private");
});
import { resizeBoard, annotationText, imageUpload, type Board } from "./artboard";
import * as wire from "./transferWire";
it("preserves a mark's image position on a letterboxed ultrawide preview", () => {
  const b: Board = {
    blocks: initialLayout,
    marks: [{ kind: "Pin", note: "glass", points: [{ x: 100, y: 160 }], color: "#ffcc33" }],
    refs: [],
    size: 0,
    screen: { aspect: 16 / 9, name: "image", url: "test" },
  };
  const wide = resizeBoard(b, 2);
  expect(wide.marks[0]!.points[0]).toEqual({ x: 265, y: 160 });
  expect(annotationText(wide)).toContain("#1 Pin at 707,427 glass");
  expect(resizeBoard(wide, 0).marks).toEqual(b.marks);
  expect(parseDesign(designData(wide.blocks, 1290), 1290)).toEqual(wide.blocks);
  expect(() => parseDesign(designData(wide.blocks, 1290))).toThrow();
  expect(() => imageUpload("data:image/svg+xml;foo", "bad")).toThrow();
  expect(imageUpload("data:image/jpeg;base64,AQ==", "ok").sizeBytes).toBe(1);
});
it("restores locally saved design versions and never assigns work on preview", async () => {
  const run = vi.fn();
  using screen = render(
    <Design members={[c]} team="test2" busy={false} lock={() => {}} run={run} />,
  );
  await screen.button("Save version").click();
  await screen.button("+ Object").click();
  await screen.button("Restore").click();
  expect(parseDesign(localStorage.getItem("captains:design:1:test2")!)).toHaveLength(4);
  expect(run).not.toHaveBeenCalled();
  localStorage.removeItem("captains:design:1:test2");
});
it("requires a matching verified stage before T3 import, supports reopening and undo", async () => {
  const req = {
    format: "captain-request-1",
    root: "C:/old",
    keys: ["p"],
    snapshot: {
      format: "captains-local-v1",
      team: "old",
      options: {
        sort: "recent",
        rows: "full",
        captains: "list",
        motion: true,
        icons: true,
        crews: false,
        hiddenViews: [],
      },
      profiles: [
        {
          ...c,
          environmentId: "old",
          projectId: "old",
          id: "old",
          name: "Director",
          notes: "private",
          crew: [],
        },
      ],
    },
  };
  const id = "de45a854-1d53-4d3e-baf8-628468729511";
  const incoming = { ...t, id: "import:codex:" + id, group: null };
  const receipt = {
    format: "captain-receipt-1",
    request: req,
    target: "C:/Game",
    projectId: "game",
    sessions: [
      {
        driver: "codex",
        id,
        model: { instanceId: "codex", model: "gpt-6.3-astra" },
        count: 12,
        verified: true,
      },
    ],
  };
  const mock = vi.spyOn(wire, "exchange");
  localStorage.setItem(
    "captains:desktop-pair:1",
    JSON.stringify({ port: 54321, secret: "a".repeat(64) }),
  );
  sessionStorage.setItem("captains:pending", "ticket");
  const attach = vi.fn().mockResolvedValue(true),
    finish = vi.fn(),
    archiveUnused = vi.fn().mockResolvedValue(true);
  db.rows = [];
  db.import.mockClear().mockImplementation(async () => {
    db.rows = [incoming];
    return { _tag: "Success" };
  });
  try {
    using screen = render(
      <Transfer
        members={[]}
        busy={false}
        lock={() => {}}
        request={() => req as any}
        attach={attach}
        finish={finish}
        archiveUnused={archiveUnused}
      />,
    );
    mock.mockResolvedValueOnce({ receipt });
    await screen.button("Reopen staged transfer").click();
    const button = await vi.waitFor(() => screen.button("Import and link 1"));
    mock.mockResolvedValueOnce({ receipt: { ...receipt, target: "C:/Other" } });
    await button.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Receipt changed"));
    expect(db.import).not.toHaveBeenCalled();
    mock.mockResolvedValueOnce({ receipt }).mockResolvedValueOnce({});
    await button.click();
    await vi.waitFor(() => expect(finish).toHaveBeenCalledOnce());
    expect(archiveUnused).not.toHaveBeenCalled();
    await screen.button("Archive 1 unused imports").click();
    expect(archiveUnused).toHaveBeenCalledWith(incoming);
    expect(sessionStorage.getItem("captains:pending")).toBeNull();
  } finally {
    mock.mockRestore();
    sessionStorage.removeItem("captains:pending");
    localStorage.removeItem("captains:desktop-pair:1");
    db.rows = [];
  }
});
