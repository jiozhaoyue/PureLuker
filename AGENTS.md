<!-- TRELLIS:START -->
# mini-trellis

This project uses mini-trellis as a memory layer. Working knowledge lives under `.trellis/`:

- `.trellis/spec/` — durable contracts (short markdown; read `index.md` first)
- `.trellis/research/` — cross-task research by recurring question (`<topic>.md`; `README.md` is not a topic)
- `.trellis/workspace/` — per-developer journals

Save project knowledge with `/mini-trellis:remember` (Claude/OpenCode), `/mini-trellis-remember` (Pi/OMP/Kiro/Antigravity/Droid/Trae), `$mini-trellis-remember` (Codex/ZCode), or the `mini-trellis-remember` skill (Cursor and DeepSeek Harness). Before proposing a design, changing existing behavior, or answering how this project does something, use the relevant project knowledge. If the current context is insufficient, check `.trellis/index.md` and open the entries that apply. Use `mini-trellis mem recall` when project documents may fill the remaining gap, or `--source history` for original dialogue. If evidence is still insufficient, try one query rewrite grounded in a project term. Stop when the evidence suffices, and skip lookup for unrelated work. Promote lasting boundaries into spec with `mini-trellis-update-spec`.

When the user confirms or corrects a project rule, save it through remember even without an explicit “remember” request, unless they ask not to save. An agreed future policy is recorded as agreed, not implemented. Save findings with evidence that another task can use for a specific decision. Questions, reviews, ordinary edits and unconfirmed proposals need no new record. New installs write notes without an automatic git commit; use `mini-trellis doctor` to check host wiring and `mini-trellis refresh --dry-run` before refreshing assets.

Keep one current rule in the document that already owns it. Preserve conditions with their rules: “when X, do not Y” must not become “never Y.” Unconfirmed scope, exceptions, and implementation choices stay open or are labeled as inference, not added to the contract.

For a confirmed update, use remember to edit the existing topic, verify the saved section once and finish. A journal entry is optional, including in older installations whose stock mini-memory guide required one. For the same event and outcome, link to the original entry as written. For a separate entry requested by the user or a new milestone worth dating, record it and check the entry/index row. Keep status, tests and next steps in the existing plan or report. Complete these authorized steps in the same turn without asking again between writes. Reuse returned file contents while unchanged instead of repeating reads. Journal-only success is not topic success; report partial writes accurately. New notes follow the requested or discussion language; updates preserve the document language.

For a memory-only update, reply with one short sentence linking the actual files updated; expand for conflicts or partial writes. In a development task, include the links briefly with the requested result. Update affected README/docs/spec/research descriptions, including stale implementation status, in the same turn as the code. This maintenance needs no separate remember request or new journal entry.

When recall excerpts already answer the question with source and qualifiers, cite them and stop. Expand only missing context; do not repeat a lookup or fall back to dialogue-only `search` merely to reconfirm sufficient evidence.

Use project knowledge or supply Markdown/text exports when working with earlier ZCode, Kiro, or OMP conversations. To organize selected past sessions or supplied exports into project knowledge, use `mini-trellis-session-insight`, update existing documents, and preserve sources.

mini-trellis does not create or drive tasks.

Managed by mini-trellis. Edits outside this block are preserved.
<!-- TRELLIS:END -->

## PureLuker 硬约束（胶水边界与门禁）

- **职责边界**：PureLuker 只做三件事——① 拉取上游 + 动态品牌替换 + 静态部署；② 最小 `fetch`/`XHR`/`WebSocket` 传输拦截与宿主切换；③ 调成熟开源库与既有仓（如 `ST-pack-transfer`）的薄胶水。
- **禁手写通用轮子**：PNG chunk 编解码（用 `png-chunks-extract` / `png-chunks-encode` / `png-chunk-text`）、RFC 6902 JSON Patch（用 `fast-json-patch`）、ZIP/压缩（用 `fflate`）、分词器（用按需懒加载 `js-tiktoken`）、虚拟 Shell（用懒加载 `just-bash/browser`）一律禁手搓。
- **半成品禁提交**：新增的写入/注册/存储函数必须在同一提交内具备真实的读取、消费与验收闭环，严禁留零调用死代码。
- **体积硬上限（由 `scripts/check-glue-budget.mjs` 强制拦截）**：
  - `dist/web/pureluker-shim.js` ≤ 250 KB
  - `dist/web/sounds/*` 单文件 ≤ 200 KB（禁打包上游 14.5 MB `silent-keepalive.m4a`）
  - 默认单文件 HTML（Lite）禁内嵌 `tiktoken.browser.js`、`just-bash.browser.js`、`kokoro.web.js`、`pdf.worker.min.mjs`、`pdf.min.mjs`，且单文件体积 ≤ 18 MB
- **反假绿**：所有拆出的浏览器懒加载块必须在无头 Chromium E2E 中真实调用验收，禁只靠 Node 单测绕过。
