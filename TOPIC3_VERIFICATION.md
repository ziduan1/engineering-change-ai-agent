# Topic 3: Engineering Change Review Desk, verification report

Run: `20261219_run1` (2026-12-19)
Run folder: `synthetic-validation-run`
Edited frontend: `repository/frontend`

## 1. Summary

The overview page is no longer a command center. It is now a review desk organised around one engineering change at a time. It has:

* a single question at the top, built from the selected change record;
* a dark drawing panel (about 60%) where the equipment illustration shows the existing design or the change overlay;
* a light evidence panel (about 40%) with four role views, verbatim excerpts and one pinned next action;
* the matrix, agent queue, stage flow and evidence chain behind disclosure controls.

The illustration is chosen and bound only from the project's own documents and records. A project whose documents do not match falls back to a source-comparison view and is never drawn.

**Results**

* Typecheck and production build pass.
* The README red-line audit returns 0/0.
* 23 of 23 view captures pass.
* 22 of 22 interaction scenarios pass: 89 of 89 assertions, 0 console errors, 0 external requests. The only failed requests are the 8 blocked deliberately in the failure tests.
* The shipped `dist` is byte-identical to the build that was tested.
* Backend source, data, the original databases and previous delivery archives are unchanged (section 6).

## 2. Changed paths

All paths are relative to `project\frontend`.

**New files** (1,610 lines)

| Path | Role |
|---|---|
| `src/pages/ReviewDesk.tsx` | Page shell; URL state (`p`, `change`, `role`, `view`, `compare`); shortcuts; heading and change picker; drawing panel; inline comparison fallback; empty and no-change states; disclosures |
| `src/components/desk/EvidencePanel.tsx` | Role tabs (sales, design, assembly, delivery); each view's evidence; AiDecisionGuard decisions; pinned next action |
| `src/components/desk/SourceCompare.tsx` | Comparison dialog: requirement V2/V1 excerpts beside the design excerpt; difference verdict; engineer notes; active SOP citations; excluded history; full-text view |
| `src/components/desk/Verbatim.tsx` | Provenance tags (原文摘录 / 系统摘要 / 规则判定 / 模型输出 / 工程师批注 / 历史文档) and the verbatim block, with highlighting that is honest when nothing differs |
| `src/components/desk/model.ts` | Part state, question templates by part kind, role owners, next-action ordering |
| `src/lib/changeDesk.ts` | Builds one "case" per change by joining IDs first: version, source documents, design finding (current, stale or unavailable), alert, citations, checks, risks. Also token diff, highlight, and section extraction |
| `src/equipment/profiles.ts` | Equipment profile vocabulary and part bindings (by `spec_key` and part kind), kept separate from the artwork |
| `src/equipment/binding.ts` | Matches a project to a profile from document text plus its change records; per-project illustration choice; document-content loader |
| `src/equipment/DroneDockArt.tsx` | Original SVG illustration of the drone battery-swap dock. All counts, zone names and overlays come from props |

**Modified files**

| Path | Change |
|---|---|
| `src/App.tsx` | The overview renders ReviewDesk. On the overview the URL's `p` is the single source of truth for the project. Workbench views get a "返回评审台" return bar. Shortcut help updated |
| `src/pages/CommandCenter.tsx` | Exports its sections for reuse in the disclosures. ChangeRouting can select a change |
| `src/components/AppFrame.tsx` | Compact header, with long titles and the "new project" label shortened below 2xl. The nav item is renamed "变更评审台" |
| `src/components/ui.tsx` | The engine badge drops its mode-code suffix below 2xl in the dark header |
| `src/index.css` | Review-desk styles. Two global tokens were darkened for WCAG AA: `--txt-3` from #7b8899 to #5f6b7c and `--wait` from #b87d00 to #8f6200 |
| `tailwind.config.js` | The same two tokens. The content glob excludes `* 2.{ts,tsx}` |
| `tsconfig.app.json` | Excludes `src/**/* 2.ts(x)`. **Baseline fix**: `App 2.tsx` caused 7 type errors, so `tsc -b` failed before any Topic 3 change (`logs/baseline_typecheck.log`) |

Files with " 2" in their names were neither edited nor deleted. A stray `src/index 3.css` was created by the SMB share when `sed -i` renamed `index.css`. It was moved to `tmp/stray_from_project/`, so the project tree holds no file that this run created by accident.

The pre-change frontend (src, configs, previous dist, " 2" copies) is preserved in `backup/frontend_before_topic3.zip`, with SHA-256 sums in `backup/frontend_before_topic3.sha256`.

## 3. Creative decisions

* **The question leads.** The heading is a question written from the change record, for example "电池仓要多出 2 个槽位，放在哪里？", rather than a page title. Each part kind (count, perimeter, module, spec) has its own template. Values always come from the records.
* **Drawing and evidence are one instrument.** A hotspot, the part list, the change chips and the "全部变更" selector all drive the same URL state. The question, overlay, evidence and next action therefore always change together, and back/forward replays them.
* **The overlay vocabulary is limited to what the records support.**
  * Amber hatching marks a conflict.
  * A hollow dashed outline marks a requirement the design lacks.
  * A green tick marks a satisfied value.
  * A dotted outline marks a record that is uncompared or stale.

  The extra battery positions are drawn over the zone that the design text names. The zone label ("机柜") is read from the design section, and the zone is not drawn when no neighbour term exists.
* **Every drawing carries a caveat.** The caption always reads "文档示意，非实测几何，不代表 CAD 干涉校核或放行结论。"
* **Provenance is visible on every piece of text.** Verbatim excerpts, system summaries, rule verdicts, model output, engineer notes and history are labelled differently. Highlights appear only where a differing value literally occurs. Otherwise the UI says "摘录中没有出现差异值，未做高亮". An omission is never highlighted, because there is no design value to contrast.
* **There is one dominant action.** The pinned next action follows the real workflow order:
  1. a pending change;
  2. a design comparison that is missing or stale;
  3. a pending finding;
  4. a pending alert;
  5. an empty checklist;
  6. open checks.

  Approval always stays a human action inside AiDecisionGuard, with the fixed warning "AI 仅作辅助提醒，不替代工程师决策".
* **Artwork is opt-in by evidence.** A profile is used only when the project's documents contain its vocabulary and at least two of its parts bind to real change records. A user can turn the illustration off per project. An explicit pick still has to bind.

## 4. Verification results

Environment: the production build served by an unmodified copy of the backend.

* Location: `isolated/project`, on `127.0.0.1:8766`.
* `LLM_API_KEY=""`, so the local engine is used and there are no remote model calls.
* Database: `isolated/db/test.db`, a copy of `delivery/test_artifacts/redesign_demo.db`.
* Browser: headless Edge driven over CDP by `tools/shot.mjs`.

The final suites ran against a clean DB snapshot (`isolated/db/test_before_interactions.db`).

### 4.1 Pass

| Area | Evidence |
|---|---|
| Typecheck (`tsc -b`) and `vite build` | `logs/final_build.log`. JS 366.59 kB (gzip 109.26 kB), CSS 59.27 kB |
| README audit (red-line terms, `\bany\b`) | 0 / 0 |
| Overlay in both directions, via button and V key; caption follows | t02, set/01–02 |
| Battery case: 4 → 6, extra positions over the cabinet zone, rail travel not covered | t01, set/02–03. Values read from the records and the design §4.2 text |
| Sealing case (§3.2): perimeter overlay, IP54 highlighted in the verbatim excerpt | t03, view 03, set/04, set/11 |
| Heater case: hollow outline, no false highlight, separate from the temperature conflict | t04, views 04–05, set/05–06, set/13 |
| Hotspot, part list (arrow keys), chips and `[` `]` stay in sync | t03, t04 |
| Four roles on one change; arrow/Home/End on the tabs; back/forward restores role and change | t05, set/07–10 |
| Comparison: highlights, provenance labels, full text located at the excerpt, Esc steps back then closes | t06, set/11–13 |
| Desk → workbench (focused finding) → "返回评审台" restores project, change and role | t07, set/20 |
| Approve a change: persisted with role, note and timestamp after reload | t08, set/21 (checked through the API as well) |
| Reject a finding: persisted after reload; next action still follows the pending change | t09 |
| Next action moves to design after approval and switches the evidence role | t10 |
| Archive exclusion: archived manuals listed only as excluded; restoring brings citations back | t11, set/14 |
| Checklist completion counts only related items; the checker is recorded | t12 |
| Checklist generation from the disclosed agent queue | t21 |
| Unrelated equipment: no drawing, source comparison, no auto match | t13, t14, view 15, set/15–16 |
| Project switch: no stale artwork or facts; switching back restores; browser back restores the project | t13 |
| Illustration off/auto choice is stored per project | t14 |
| Empty project: upload and import offered, other projects linked, nothing seeded (API confirms 0 documents) | t15, set/17 |
| Backend unavailable, then retry recovers | t16, set/23 |
| Refresh failure keeps the last state, with an error banner | t17, set/24 |
| Document text unavailable: no drawing, reason shown in the chooser | t18 |
| Loading state under injected latency | t19, set/22 |
| Reduced motion: ambient connector animation disabled | t20 |
| Knowledge drawer opens in one click | t22 |
| 1366×768 first viewport holds the question, active part, overlay, cited excerpt and next action | view 06 (asserted by bounding boxes) |
| 1920×1080 and presentation mode at 1920 and 1366 | views 01–05, 18–19 |
| 390 px stacks question → drawing → evidence → action, with no horizontal overflow | view 20 (order asserted), views 21–22 |
| Contrast: computed ratios ≥ 4.5:1 for body and secondary text and for the amber status text after the token change | `#5f6b7c` on white 5.41, on #f5f7f9 5.04; `#8f6200` on #fbf3dc 4.84; dark-panel text `#9fb3c8` on `#0b1626` 8.43 |
| Fixed AI warning present; no automatic approval anywhere | t01. Decisions only through AiDecisionGuard buttons |
| No external network requests in any scenario | `results.json` (external = 0) |

The unrelated project is "光伏电站巡检车（陌生设备测试）", project 6 in the test DB. Its five documents use the texts of the backend's own `test_real_data_switch_without_code_changes` fixture, saved in `testdata/unrelated_pv_vehicle/`; the design document is `.md` instead of `.docx`. They were uploaded, extracted (V1 → V2, 5 changes) and compared through the real API.

### 4.2 Fail

None in the final runs. Failures found and fixed during the run:

* **Project ping-pong.** The desk rewrote `p` from `projectId` while App rewrote `projectId` from `p`, so a project switch could flip back and forth and trip Chromium's navigation throttling. Fix: on the overview the URL is the only source of truth.
* **Horizontal overflow at 390 px.** The change picker was 40 px wider than the viewport.
* **First viewport at 1366×768.** The next action sat 7 px below the fold.
* **False highlighting on omissions.**
* **Duplicate supporting sentence** where markdown markers differed.
* **Line-clamp leak** of a partial extra line.

Three first-run test failures were faults in the tests themselves: a fixed wait was too short after reload on the SMB-hosted DB, an archive assertion was too broad, and one scenario depended on state left by a previous run. The tests were corrected and the final suites were run on a clean DB.

### 4.3 Not tested

* The real backend on port 8000 with the original DB. This was deliberately not started, to keep everything isolated.
* The upload modal and the "导入 data" import button driven through the UI. The fixture uploads went through the API. Both components are unchanged from before Topic 3.
* Alert acknowledge/resolve through the desk's assembly view. The same AiDecisionGuard path was exercised for a change and a finding, but not for an alert.
* Screen readers, Firefox and Safari, touch devices, and high-contrast mode.
* Real model output (`LLM_API_KEY` empty). Model-output provenance labels are implemented but were not exercised with live model text.

## 5. Limitations

* **The drawing is a document-based illustration**, not CAD geometry. It is drawn only for the one profile in `src/equipment/profiles.ts` (drone battery-swap dock). Other equipment gets the source-comparison view until a profile and artwork are added. Adding one requires no change to the business logic.
* **Data quality comes through unchanged.** For the unrelated project the backend extracted "适配机型/对象 → 保持不变" as a change, and the desk shows it faithfully as the first question.
* **The design text for that project has no headings**, so its excerpt is shown as "未定位章节".
* **The demo DB has two projects with the same name** ("界面走查项目", ids 4 and 5).
* **No Vite dev server.** Its file watcher fails on the SMB share, so all testing used the production build.
* **npm could not install on the share** (EBADF / WinError -2146893818 on large directory listings). `tools/install_deps.py` installs the exact lockfile tarballs instead: 136 installed, 51 optional platform packages skipped. `node_modules` lives in `project\frontend` and is git-ignored.
* **Path portability:** builds were executed from a local working directory. No network share is required.
* **The darker tokens apply app-wide.** `--txt-3` and `--wait` affect the workbenches as well; this is a contrast improvement.
* **The test DB keeps the test decisions.** `isolated/db/test.db` holds them; the clean snapshot and the post-iteration state are kept beside it.

## 6. Integrity checks

* `diff -r` between `project\backend` and the isolated copy shows no source differences. The only entries are the original's own `storage/redesign_demo.db` and the copy's five fixture uploads.
* `project\data` is identical to the copy.
* `delivery\test_artifacts\redesign_demo.db` is byte-identical to `isolated/db/reference_readonly_copy.db`.
* No file under `project\backend`, `project\data` or `delivery` is newer than the start-of-run backup.
* Topic 5, the LPV SDK and earlier delivery archives were not touched.
* TEMP/TMP, the npm cache and the pip cache all pointed into the run folder. No global installs were made and no project copy exists on C:.

## 7. Build location

* **Shipped build:** the backend serves the generated `frontend/dist` directory when it exists. The build is reproducible with `npm run build`.
* **Rebuild:** `bash tools/build_test.sh "<outDir>"`, run from Git Bash with `L:` mapped.
* **Re-run the tests:**
  1. `bash tools/start_backend.sh`
  2. `node tools/shot.mjs scenarios/views.json`
  3. `node tools/shot.mjs scenarios/interactions.json`

  Restore `isolated/db/test_before_interactions.db` first for a clean run.

## 8. 60-second demo route

1. **0–10 s.** Open the desk (`#/overview?p=2`). Read the question "电池仓要多出 2 个槽位，放在哪里？". The amber hatching shows two new positions where the design puts its cabinet.
2. **10–18 s.** Press **V** to see the existing design (4 bays, cabinet zone), then **V** again for the change.
3. **18–28 s.** Click the **舱门密封** hotspot. The question, perimeter overlay and the §3.2 excerpt with IP54 highlighted all change together. Press **C** for the side-by-side comparison, open the full text, and press Esc twice.
4. **28–36 s.** Press **]** to reach **电池仓加热**: the outline is hollow because the design lacks it, and nothing is falsely highlighted. Press ] again for the temperature conflict, which the caption calls a separate record.
5. **36–48 s.** Switch the role tabs: assembly (active SOP citations, archived manual excluded), delivery (related checks only), then sales (requirement V2 excerpt). In the sales view, click **工程师确认** under the fixed AI warning: the change is approved and the next action moves on to the design review.
6. **48–56 s.** Open "在设计工作台打开", then "返回评审台": the same change and role come back.
7. **56–60 s.** Switch to the photovoltaic inspection vehicle project. No drawing is invented: the desk shows source comparison and the same four roles.
