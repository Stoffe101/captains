# Moving a Captain team between Windows PCs

This is a preview for T3 Code **0.1.17**, Windows PowerShell 5.1 and Node 24. Use the same version of this frontend on both PCs. The companion in this checkout handles private files locally. The frontend calls T3's own session scanner and importer. The helper opens SQLite read-only and never starts, interrupts or messages an agent.

## Before moving

- Use two independent PCs or completely separate test homes, each with its own local T3 server. Sign in to the matching Claude Code and Codex accounts on the destination. Default provider instances only. This version supports one shared local checkout and top-level Captains.
- Use only a package you created and kept private. Native transcripts may contain source code, commands, sensitive tool output and secrets. Keep the passphrase separate. The selection and receipt contain **plaintext** local profile information, notes and paths. Keep those on their respective machines outside the project.
- Finish or safely pause work and queued jobs. Save the game, docs, task assignments and any uncommitted changes. Close or release the Unity build lock. Have one machine write to the project at a time. Nothing in this tool disables the original team.
- Keep a separate backup of your project and T3 data. Transfer the actual project independently, including unpushed changes, important ignored files, Git LFS assets, Unity .meta files, Packages and ProjectSettings. Check the destination project against the source before opening it for work.
- The helper reads T3CODE_HOME (default ~/.t3), CLAUDE_CONFIG_DIR (default ~/.claude), CODEX_HOME (default ~/.codex) and ~/.t3-captains. Custom instance roots, WSL and remote servers are outside this preview. Do not copy entire provider homes, account files or the T3 database over the desktop.

## Laptop

1. In Captains select one local project. Choose **Backup → Export team**. This produces a small .captain-request selection. The button stays disabled for busy teams.
2. Run **Captain-Transfer.cmd** from this fork, choose **E**, select the request and a new filename ending in .captains. Choose a long unique passphrase. Check the names, archive counts and missing attachments in the verification report.
3. Move only the encrypted .captains package to the other PC over a private channel. Keep the original team idle and available as a fallback.

## Desktop

1. Add your copied checkout to T3 as a **fresh local project**. Leave it empty of threads. Use a folder with no prior CLI sessions. Skip any onboarding import. Check that the path, Git repository and contents are correct. Prefer the same absolute path on both PCs when possible.
2. Run **Captain-Transfer.cmd → I**, choose your trusted .captains file, the destination folder and a new .captain-receipt file. Enter your passphrase. Review the dry run. Type **IMPORT** to create the native session files and local receipt.
3. In the local desktop frontend choose **Backup → Import team**. Select the receipt, check the project path, members and models, then choose **Import and link**. T3 scans this whole project for recent native sessions and uses its default import permissions, normally full access. A count mismatch blocks linking. No work prompt is sent. Check permissions, tools, model and reasoning for each member.
4. Open each imported thread. Ask for a read-only continuity check before assigning new work. Compare the answers with what was saved on the laptop. For example, ask “Do not edit files or delegate. State your current working folder, role, last decision, verified work, open issues and next step. Identify the other Captains by looking up the current roster. Do any old paths or thread IDs still need updating?” Check the answers independently. Resume the Director first and the other developers only after confirming the shared checkout.

## What survives

The package includes the active saved provider transcript per Captain, provider session ID, model selection, local Captain profiles, notes, portraits, project mark, available per-Captain CAPTAIN.md, archived T3 message records and available referenced message attachments. The helper uses scrypt and AES-256-GCM and verifies the archive before reporting success. On restore, it maps project directory metadata, copies private notes to the new Captain IDs and prepares a local receipt. It leaves historical messages intact. Old paths or agent IDs inside prose may be stale.

T3 creates **new T3 thread IDs** connected to the provider sessions. Each Captain gets a new group based on the new thread ID. The desktop importer can display only a subset of a long transcript (up to 200 messages in this version). **H** in the helper writes an independent plaintext archive of T3 messages, notes and attachments to a new .history folder beside the package. Attachment files are inert .bin copies. The archives do not automatically reattach files to T3 or expand the active context window.

Context already compacted, in-memory state, tool processes, pending approvals, previous provider sessions, provider-side auxiliary files, global memory, credentials, worktrees, crew threads, old T3 event timelines and schedules are outside this transfer. Crew references in the selection are historical only. Project or personal instructions kept outside the checkout need separate review. Never assume a provider retained every fact just because its transcript is visible.

## If something fails

- No write occurs during helper preview. Existing native IDs, occupied projects, ambiguous histories, linked paths and dependent Codex histories are refused. No overwrites or database replacement. A caught staging failure attempts to remove only files newly created by that operation. Do not rerun an import blindly after a crash.
- A UI import may stop after T3 has already created some threads. Inspect the reported count. Reuse the same receipt for untouched imported threads. The UI refuses threads with runs, foreign groups and different projects. It does not roll back T3 history. Never delete existing sessions to force a retry. Keep using the source if the desktop has not begun work.
- Transfer limits are 20 members, 192 MiB per transcript, attachment or message archive, 1 GiB total uncompressed and 512 MiB packaged. Processing is in memory. T3 also has its own discovery, retention and history limits.
- On a return trip to an already used PC, this preview refuses conflicting session IDs. It is a one-way copy to a clean destination, not a sync engine.

## Design

Select one team and open **Team controls → Design**. Drag blocks and resize them using the corner. Change labels, dimensions and colors. Drafts are local to the team on that device. **Review before sending** targets a single idle Captain. The prompt requests design feedback only. Only **Send layout** submits it. Open the Captain's response, then use **Load latest layout** or paste the returned JSON. Imported layouts accept bounded rectangle data only. This is a schematic editor, not a Unity scene editor or a live multiplayer canvas.

## Testing

Run `node --test *.test.mjs` with Node 24. In a disposable patched T3 web checkout run `vp test run src/components/captains --project unit`. To test the CLI round trip, use two independent disposable homes and mock endpoints. Verify that the next request contains the prior user and assistant markers, the original provider ID and the correct **current** working directory. Do not test transfer by importing over your real team.
