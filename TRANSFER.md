# Moving a Captain team between Windows PCs

This branch targets T3 Code **0.1.17**, Windows PowerShell 5.1 and Node 24. Use this same frontend and companion version on both computers. It supports the default local Claude Code and Codex instances and top-level Captains sharing one local checkout. It opens T3 SQLite read-only. Only the T3 frontend invokes T3's importer and changes settings on the matching imported threads.

## First use

1. Build the `captain-transfer-lab` branch as described in the README. Keep the checkout. Pair only with code and a frontend you trust.
2. On each PC open **Connect-Transfer.cmd** from this checkout when transferring. Leave the console open while using the wizard. In **Backup → Pair this PC** pick `%USERPROFILE%\Captains-Transfers\Windows.captain-link`. Pairing persists locally. A new login or closed console requires starting the companion again. No startup task is installed.
3. Keep the link file private. It grants access to the local transfer actions. The desktop stores the pairing key locally and uses encrypted requests to a listener restricted to 127.0.0.1. Close the console after use. **Forget this PC link** removes the saved frontend pairing. To revoke old links, close the companion, remove that machine’s link file and pair again.
4. Sign in to the matching providers on the receiving computer. Match versions, model availability, local tools, project instructions, MCP configuration and Unity version. The wizard checks T3 build compatibility, session files and available saved state. It cannot certify account access, drivers, running tools or the capabilities of another PC.

## Export

- Save work first. Let runs, queued messages and background workers finish or pause safely. Release Unity locks, stop scheduled jobs that can write to the checkout and keep a separate backup. The wizard does not stop agents, copy running processes, or make the original team inactive.
- Select a local project and open **Backup → Export team**. For an optional baseline use **Optional context interview → Before moving**. Check the recipients and confirm. This sends a real prompt to each listed idle Captain. It asks for no commands or changes, uses normal permissions and consumes quota. It adds a message and reply to those threads. Skip it for a silent transfer. Wait for replies before proceeding.
- Choose **Include project files** if you want a working tree snapshot. **Check team** reads the latest saved session and verifies identity, ownership, idle state, conversation roles and paths. Review models, counts, exclusions and missing attachments. Inspect the project yourself for private files.
- Choose a unique long passphrase, repeat it and select **Encrypt and export**. Store the passphrase separately. Transfer only the new **.captains** file and, if selected, its matching **.captains.project** sibling privately. Keep their names together. A lost passphrase cannot be recovered.
- The package uses scrypt and AES-256-GCM. It includes the current provider transcript, provider ID, model selection, profile, portrait, project mark, local notes, available CAPTAIN.md, archived T3 messages and available directly referenced attachments. Historical conversation text stays intact. The optional interview baseline is captured from the latest assistant message when it starts with CAPTAIN-BEFORE.

### Optional project files

The encrypted companion streams eligible working files in chunks, including uncommitted changes, Unity .meta files, Packages and ProjectSettings. Up to 100,000 files and 64 GiB uncompressed are supported. It skips common generated Unity directories, build outputs, .git, local IDE state, dependency caches and common secret filenames. See [the complete filter](project.mjs). Linked files and directories are rejected. Some ignored files and embedded secrets can still be included. A file snapshot does not recreate Git history, empty directories, NTFS permissions or externally stored LFS objects. Reconnect source control separately and verify files before development. Alternatively copy a complete checked-out repo yourself, including unpushed work, and leave the option off.

## Import and verify

1. Register a **fresh local project** in T3 with no old threads or previous CLI sessions for that path. Skip any onboarding import. For a bundled snapshot start with an empty folder. Otherwise prepare the matching copy of the project first.
2. In **Backup → Import team** pick the .captains file, target project and passphrase. **Return as a separate copy** creates new native IDs so an older A-side team stays intact. Use it when moving from laptop to desktop and back to a **different project folder** on the laptop. The usual first move preserves the provider IDs. Both modes create new T3 IDs. They never merge work or synchronize two independent copies.
3. Use **Preview import**. Review the team, models, project size and destination. The preview expires after ten minutes. **Restore files** writes only new files, verifies hashes and message content, maps structural directory fields and rewrites literal project prefixes in Captain notes. It saves a private local receipt. No new work starts.
4. Check the members and target again. **Import and link** rechecks the staged files, then calls T3's project-wide scanner and importer. Unexpected counts or providers block linking. T3 default import permissions normally allow full access. Only the matching fresh imported threads get their model settings, title, group, pin and profile restored. Review the result before messaging anyone.
5. For a continuity check, select the restored team, open the export tab's **Optional context interview → After moving** and confirm the recipients. Wait for replies, then use **Check team → Compare context**. Compare their role, collaborators, last decision, verified work, next task and directory yourself. A verified transcript proves preserved message data. The interview helps judge recall. Neither ensures every previous detail is in the model's active context.
6. Confirm the new roster and real checkout independently. Start the Director first and keep only one machine writing to the project. Leave the original team available as a fallback.

## Recovery

- Nothing is written during preview. Wrong passwords, corrupt archives, occupied destinations, existing native IDs in normal mode, linked paths and dependent Codex histories block the operation. Caught staging errors trigger rollback of newly created files. Inspect any reported cleanup failure.
- Before linking, **Undo staged files** rechecks every staged file and refuses if any changed or if T3 has claimed the destination. **Reopen staged transfer** works in the same frontend session while the companion is still running. Keep both open until the move is complete.
- Once T3 has imported threads, the wizard can **archive unused imports** from a fresh paired import during the open dialog. This is reversible through T3. It leaves project files, provider sessions and database history intact. Used threads are protected. A T3 import is not a single database transaction. A crash or partial import can require manual inspection. Never overwrite or delete the originals to force a retry.
- The manual path is **Backup → Manual file transfer → Download selection**, then **Captain-Transfer.cmd → E**. For import use **I**, review, type **IMPORT** and use **Manual file transfer → Open receipt** to link. A trusted receipt can also resume interrupted linking for untouched threads. Manual receipts do not provide the paired pre-link file recheck or in-memory undo. Link files, selection files and receipts are private plaintext and should stay on their respective PCs.
- **Captain-Transfer.cmd → H** extracts private T3 messages, notes and attachment files into a separate plaintext .history folder. T3 can display a subset of a long history, up to 200 messages in this version. Archived attachments are not automatically reattached.
- Historical text may still mention old paths and IDs. Compacted details, live context windows, model caches, global memories, credentials, approvals, schedules, previous provider sessions, worktrees, crew threads, external files and old T3 event timelines are outside the transfer. Default roots follow T3CODE_HOME, CODEX_HOME, CLAUDE_CONFIG_DIR and ~/.t3-captains. Custom instances, WSL and remote servers are unsupported.
- Team package limits are 20 members, 192 MiB per transcript, attachment or message archive, 1 GiB total uncompressed and 512 MiB packaged. The separate project stream has its own limits. T3 also has discovery, history and retention limits.

## Interactive Design

Open **Team controls → Design**. Drafts and up to ten named versions per team are local to the device and excluded from Captain Transfer.

- Add a PNG, JPEG or WebP screenshot. This starts a clean canvas. Undo restores the previous one. Add up to three references. Images are converted to JPEG and downscaled if needed.
- Use Select, Pin, Arrow, Circle and Pen. Numbered marks accept comments. Drag layout blocks or resize from the corner. Choose 1920 × 1080, 2560 × 1440 or 3440 × 1440. These are schematic previews, not live Unity renders.
- Save a named version, edit, then **Compare** with that version or the original screenshot. Use the slider to inspect differences. Restore brings back the version.
- Select one idle Captain. **Review before sending** previews the feedback prompt. **Send layout** requests a revision. Open the response and use **Load latest layout** or paste the matching JSON. The returned data can change rectangular blocks only. **Assign implementation** instead shows a separate approval step. Only **Approve and assign** requests actual project changes. Check the recipient, images and prompt before confirming.

## Disposable tests

Run `node --test *.test.mjs` with Node 24 from the fork root. In a patched disposable T3 web checkout run `vp test run src/components/captains --project unit`. For the browser exercise use an isolated checkout with local React 19, React DOM 19 and esbuild 0.28. Run `node lab/browser.mjs` and open browser-test.html only in a clean disposable browser profile. It uses synthetic screenshots, local test storage, mocked T3 controls and no provider calls. For native round trips, use two isolated provider homes and mock endpoints. Verify both prior turns, the resumed IDs and current working directory. Never point a disposable test at a production profile.
