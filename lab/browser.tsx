import { createRoot } from "react-dom/client";
import { Design } from "../src/captains/Design.tsx";
import { MoveDesk } from "../src/captains/MoveDesk";
const log = document.querySelector("#result")!;
const root = createRoot(document.querySelector("#app")!);
const checks: string[] = [];
const pause = (n = 50) => new Promise((resolve) => setTimeout(resolve, n));
const check = (condition: unknown, label: string) => {
  if (!condition) throw Error(label);
  checks.push(label);
  log.textContent = checks.join("\n");
};
const query = (s: string) => document.querySelector(s) as HTMLInputElement;
const by = (label: string) => query('[aria-label="' + label + '"]');
const button = (name: string) =>
  Array.from(document.querySelectorAll("button")).find((b) => b.textContent === name);
async function until(test: () => unknown, label: string) {
  for (let i = 0; i < 200; i++) {
    if (test()) return;
    await pause(50);
  }
  throw Error("Timeout " + label + " " + document.querySelector("#app")?.textContent?.slice(-250));
}
async function click(name: string) {
  await until(() => button(name) && !button(name)?.disabled, name);
  button(name)!.click();
  await pause();
}
async function value(label: string, v: string) {
  const el = by(label);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, v);
  el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  await pause();
}
async function upload(label: string) {
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 360;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#287c5b";
  ctx.fillRect(0, 0, 640, 360);
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!)));
  const dt = new DataTransfer();
  dt.items.add(new File([blob], "sample.png", { type: "image/png" }));
  const el = by(label);
  el.files = dt.files;
  el.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => !query("fieldset").disabled, "image ready");
  await pause();
}
const sends: any[] = [],
  actions: string[] = [];
const props = {
  members: [{ key: "one", thread: { id: "synthetic", title: "Disposable" } }],
  team: "isolated-" + crypto.randomUUID(),
  busy: false,
  lock: () => {},
  run: async (...a: any[]) => {
    sends.push(a);
    return true;
  },
};
async function test() {
  root.render(<Design {...(props as any)} />);
  await until(() => by("Layout editor"), "canvas");
  await upload("Screenshot");
  await until(() => button("Remove screenshot"), "screenshot");
  await upload("Reference");
  check(!!button("Remove reference 1"), "reference");
  const svg = by("Layout editor") as any;
  // Synthetic events do not register an active OS pointer. Capture itself is outside this test.
  svg.setPointerCapture = () => {};
  for (const name of ["Pin", "Circle", "Arrow", "Pen"]) {
    await click(name);
    const r = svg.getBoundingClientRect();
    for (const [type, offset] of [
      ["pointerdown", 0.33],
      ["pointermove", 0.58],
      ["pointerup", 0.58],
    ] as const) {
      svg.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          button: 0,
          clientX: r.x + r.width * offset,
          clientY: r.y + r.height * offset,
        }),
      );
      await pause();
    }
  }
  check(!!by("Comment 4"), "all four drawing tools");
  await value("Comment 1", "Softer reflections");
  await value("Resolution", "1");
  check(svg.viewBox.baseVal.width === 960, "1440p");
  await value("Resolution", "2");
  check(svg.viewBox.baseVal.width === 1290, "ultrawide");
  await value("Version name", "Approved");
  await click("Save version");
  await click("+ Object");
  await click("Compare");
  check(!!by("Before and after"), "comparison");
  await value("Before and after", "27");
  await click("Restore");
  check(!by("Object") && by("Comment 1").value === "Softer reflections", "restore saved version");
  root.render(<p>Unmount</p>);
  await pause(150);
  root.render(<Design {...(props as any)} />);
  await until(() => by("Comment 1"), "indexedDB reload");
  check(
    by("Comment 1").value === "Softer reflections" && by("Resolution").value === "2",
    "persistent draft",
  );
  await value("Design recipient", "one");
  await click("Review before sending");
  await until(() => button("Send layout"), "feedback preview");
  check(!sends.length, "no implicit send");
  await click("Back");
  await click("Review before sending");
  await click("Send layout");
  check(
    sends.length === 1 &&
      sends[0][2].includes("Softer reflections") &&
      sends[0][2].includes("Do not edit"),
    "review routing",
  );
  const images = sends[0][4];
  check(
    images.length === 3 && sends[0][5] === true,
    "source, markup and reference sent to idle target",
  );
  const image = new Image();
  image.src = images[1].dataUrl;
  await image.decode();
  check(image.width === 3440 && image.height === 1440, "annotated JPEG dimensions");
  const c = document.createElement("canvas");
  c.width = 344;
  c.height = 144;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(image, 0, 0, 344, 144);
  check(ctx.getImageData(165, 32, 1, 1).data[1] > 95, "screenshot visible in JPEG");
  check(
    ctx.getImageData(0, 0, 344, 144).data.some((v, i) => i % 4 === 0 && v > 200),
    "annotations visible in JPEG",
  );
  await click("Assign implementation…");
  await until(() => button("Approve and assign"), "approval");
  check(sends.length === 1, "implementation waits for approval");
  await click("Approve and assign");
  check(
    sends.length === 2 && sends[1][2].includes("Implement this approved layout"),
    "explicit handoff",
  );
  const k = "captains:desktop-pair:1";
  if (localStorage.getItem(k)) throw Error("Use a fresh lab profile");
  localStorage.setItem(k, "{}");
  window.fixtureExchange = async (p) => {
    actions.push(p.action);
    return {
      rows: [{ name: "Director", model: "Fixture", messages: 48, missingAttachments: 0 }],
      file: "test.captains",
    };
  };
  root.render(
    <MoveDesk
      {...(props as any)}
      ready
      request={() => ({})}
      destinations={[]}
      staged={false}
      ticket=""
      setTicket={() => {}}
      onReceipt={() => {}}
    />,
  );
  await click("Check team");
  await value("Passphrase", "test-only-1234");
  await value("Confirm passphrase", "not-equal");
  check(button("Encrypt and export")!.disabled, "mismatched passphrase rejected");
  await value("Confirm passphrase", "test-only-1234");
  await click("Encrypt and export");
  check(actions.join(",") === "check,export", "export requires preflight");
  await click("Before moving");
  check(sends.length === 2, "interview opt-in");
  await click("Send to 1 idle Captains");
  check(sends.at(-1)[2].includes("CAPTAIN-BEFORE"), "interview delivered to mock");
  localStorage.removeItem(k);
  document.title = "PASS";
  log.textContent += "\nPASS " + checks.length;
}
test().catch((e) => {
  document.title = "FAIL";
  log.textContent += "\nFAIL " + e.message + "\n" + e.stack;
});
