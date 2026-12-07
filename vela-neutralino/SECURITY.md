# Vela Desktop (Neutralino) — Security Notes

The desktop shell wraps the same Vela engine in a Neutralino webview that is
granted **native filesystem capabilities** the browser/artifact runtimes
never have: `filesystem.*` (to read/write decks on disk). This raises the
stakes of any in-app XSS: in the artifact sandbox a sanitizer bypass is
contained DOM XSS; **in this webview the same bypass could reach
`Neutralino.filesystem.*` and read/overwrite files inside the user's
allowed roots.**

`os.spawnProcess` — the host command-execution primitive — is **not granted to
the webview**. With it absent, even a full script-execution escape in the
webview has no exec to call, so the worst case is bounded to file reads/writes
within the allowed roots (see layer 3), not host RCE. The AI integration's
process execution is delegated to a separate, hardened **gatekeeper extension**
(layer 5) that can launch only the two whitelisted agent binaries; the webview
reaches it over a token-authenticated loopback socket, never by spawning.

The primary defense remains the engine's deck-JSON sanitization
(`validateAndSanitizeDeck` / `sanitizeSvgMarkup` / link sanitizers — see the
repo-level `docs/SECURITY.md`). The measures here exist to **contain the
blast radius if that primary defense is ever bypassed.**

The shell also surfaces an **explicit "externally authored deck" warning**
on every deck open (see `resources/js/deck-warning.js`). Vela is intended
for personal authoring with AI-agent assistance — opening someone else's
deck is the primary social-engineering vector and the warning forces an
acknowledgment before the deck mounts.

## Layers in place

1. **Content-Security-Policy** (`resources/index.html`, `<meta http-equiv>`).
   Active directives: `object-src 'none'`, `base-uri 'none'`,
   `frame-ancestors 'none'`, `form-action 'none'`, and a `connect-src`
   restricted to same-origin + the local Neutralino WebSocket bridge
   (`localhost`). These block plugin/embed injection, `<base>` hijacking,
   clickjacking/framing, form-based exfiltration, and arbitrary network
   exfiltration — none of which the legitimate app needs.

2. **Minimal `nativeAllowList`** (`neutralino.config.json`). Only the native
   methods the shell actually calls are exposed, enumerated one by one —
   **no namespace wildcards** (`os.*`, `filesystem.*`, `window.*`, `app.*`,
   `storage.*`, `events.*`) and no unused namespaces (`clipboard.*`,
   `computer.*`). A wildcard silently admits every current *and future*
   method in that namespace to the native bridge, including ones the app
   never calls — a namespace can carry a path-writing primitive that has
   nothing to do with why the namespace was granted in the first place, so
   admission is enumerated per-method instead.

   `enableExtensions` is on (so Neutralino launches the
   gatekeeper at startup); the client's init then makes one **read-only**
   `extensions.getStats` call, so that single method is granted — but
   **`extensions.dispatch` / `extensions.broadcast` are deliberately NOT in the
   allowlist**, so the webview cannot message or send data to the extension. It
   reaches the gatekeeper only over a token-authenticated loopback socket,
   keeping the webview's native surface minimal. `debug.log` is granted for the
   same reason — the client library's internal error handler writes to the
   fixed runtime log file (`logging.writeToLogFile` is on); it takes a message,
   not a path, so it carries no arbitrary-path capability. `window.setTitle`
   is granted so the native title bar can show the open deck's title; it
   takes only a string, which the shell passes as plain text — no path, no
   markup, no command. The deck title is untrusted and can arrive unsanitized,
   so `window-glue.js` filters it before the call: non-string → plain app
   name; NFKC; control, format (bidi, zero-width, soft hyphen, tag), private-use,
   unassigned, line/paragraph-separator and default-ignorable characters
   dropped; blank-rendering glyphs turned into a space; whitespace collapsed;
   capped at 200 code points (same policy as `_safe_term.py` `term_label`).
   The title always reads `Vela Slides - <title>`; only a title that is exactly
   "Vela Slides" shows as the plain app name, so deck text never stands alone
   as the window title. This is the one documented exception to clause (c) of
   the invariant in `docs/SECURITY.md`. Re-audit with:
   ```
   grep -rhoE "Neutralino\.[a-zA-Z]+\.[a-zA-Z]+" resources/ | sort -u
   ```
   Any method in the allowlist that no longer appears in that list should be
   removed.

   **`os.spawnProcess` is intentionally NOT granted to the webview.** Process
   spawn is the host command-execution primitive and the single largest
   XSS→RCE risk, so it stays out of the allowlist. The AI integration does not
   re-introduce it: exec is moved into a separate **gatekeeper extension**
   (layer 5), exactly the mitigation flagged as the prerequisite for any AI
   re-enablement. The webview only knows how to make a token-authenticated
   loopback request; it has no way to spawn a process or to ask the gatekeeper
   to run anything other than the two whitelisted agents.

3. **Filesystem path guard** (`resources/js/fs-guard.js`). The shell still
   needs several `filesystem.*` methods (enumerated in `nativeAllowList`, not
   a wildcard — see layer 2) to read/write decks and app config, so a
   script-execution escape could otherwise read/write arbitrary files.
   `fsGuard.install()` (called in `nl-boot.js` right after
   `Neutralino.init()`) wraps every `Neutralino.filesystem.*` method so its
   path argument(s) must resolve inside an explicitly-allowed root. Only
   two roots are ever registered:

   - The **user's decks folder** — registered by `deck-io.js` when the user
     picks it via `os.showFolderDialog`, **or** when the user opens a specific
     deck file directly (double-click / file association / CLI argument), in
     which case the file's containing folder becomes the root. Both are
     explicit user choices, so the trust model is identical. **This is the
     only location deck saves can write to.** All in-app edits flow through
     `deckIO.saveCurrent` → `Neutralino.filesystem.writeFile` with a path
     under this root.
   - **`~/.vela`** — registered by `config-store.js` for the global app
     config (`config.json`, recent folders) and per-folder trust state
     (`<folder>/.vela/trust.json`). Holds no deck content.

   Traversal (`..`) segments and prefix-sibling paths (`/Decks` vs
   `/DecksEvil`) are rejected. `fsGuard.allow` additionally refuses a
   whole-volume root (a bare drive `C:`, POSIX `/`, or a share-less UNC host
   `//server`), so neither the folder dialog nor the direct file-open path can
   ever widen the guard to an entire drive — the caller fails closed instead.
   Re-audit allowed roots with:
   ```
   grep -n "fsGuard.allow" resources/js/*.js
   ```
   This guard wraps the client-side `Neutralino.filesystem.*` object only.
   It is enforced in the webview's JavaScript, not by the native runtime.
   It is defense in depth, not a sandbox: same-realm JS can never be
   reliably contained by it. Containment rests on the invariant that no
   deck value reaches a script context (the sanitizers and the CSP). It is one
   layer of a two-layer model, not a standalone guarantee: the
   `nativeAllowList` (layer 2) is the deny-by-default **admission gate** —
   it decides which native methods same-realm JS can reach at all, and a
   path-writing method left off that list is unreachable regardless of
   fs-guard. `fs-guard` then **confines** the `filesystem.*` methods that
   *are* admitted to the two roots above. Both layers must hold: a
   namespace wildcard in `nativeAllowList` would admit a path-taking method
   fs-guard never wraps (it only wraps `Neutralino.filesystem.*`), and a
   bug in fs-guard would widen the admitted methods' reach beyond the two
   roots. Combined with no `os.spawnProcess`, this pair reduces the file
   reach of shell code and of a partial bypass to those two roots. It does
   not guarantee that same-realm script cannot read or write other files;
   that guarantee comes only from keeping deck values out of script
   contexts.

4. **Inert error/UI surfaces** (`resources/js/nl-boot.js`). Strings that may
   contain attacker-controlled deck content (validator errors, agent
   stderr/stdout, on-disk filenames in the deck picker) are rendered with
   `textContent`-only DOM nodes — never `innerHTML` — so a filename like
   `<img src=x onerror=…>.vela` cannot execute.

5. **Hardened agent gatekeeper** (`extensions/agent/main.go`, a compiled
   Node-free binary; webview side in `resources/js/agents-bridge.js`).
   Neutralino launches the gatekeeper at startup; it is the **only** process
   permitted to spawn a child, and only the two whitelisted agent binaries
   (`claude` / `copilot`). Key properties:
   - **Loopback + token.** It binds `127.0.0.1` on an ephemeral port and writes
     the port + a random per-launch token to `~/.vela/agent-ext.{port,token}`.
     Every request must carry the token (constant-time compared), so other
     local processes cannot drive the user's agents.
   - **Fixed binary, locked args.** The binary is a constant chosen from a
     two-entry allowlist; the prompt is data only — passed on **stdin**
     (claude) or as a single argv element (copilot) — and run via `os/exec`
     with an argument array (**no shell**), so it can never be reinterpreted as
     a command.
   - **No capabilities.** Claude runs with `--disallowed-tools` covering all
     file/shell/web/edit tools; Copilot is `--deny-tool`'d for shell/write/read/
     url and never given `--allow-tool`/`--allow-all-tools`. The agents act as
     chat-completion endpoints only.
   - **No secrets in its log.** The startup handshake from the runtime carries
     the native access token. The gatekeeper logs only the outcome of that
     handshake (parsed or not, and the port) to `~/.vela/agent-ext.log`, never
     the handshake line itself.
   - **Consent.** The webview gates the first AI use of each session behind a
     confirm modal (`trust.js`); when more than one agent is installed the user
     picks one there and can switch later.
   The webview itself spawns nothing and has no `extensions.dispatch`
   capability — see layers 1–2.

6. **Externally-authored-deck warning** (`resources/js/deck-warning.js`).
   A modal shown on every deck load (initial boot + picker selection)
   reminds the user that Vela is intended for personal authoring with AI
   agents, and that externally authored decks should never be trusted. The
   user has to explicitly acknowledge before the deck mounts. There is no
   "don't show again" — the reminder is the point. This is a behavioural /
   social-engineering defense, layered on top of (not in place of) the
   technical sanitizers and the no-`os.spawnProcess` posture.

7. **Update notifier** (`resources/js/update-check.js`). Fetches a static JSON
   manifest from `raw.githubusercontent.com` once per 24 hours to check for
   new Vela releases. This is the app's **first outbound network connection**.

   **No new native permissions.** The release URL is opened via
   `window.open(url, '_blank')` (standard web API, delegated to the system
   browser by the webview), not via `Neutralino.os.open`. The
   `nativeAllowList` is unchanged.

   **Release URL is hardcoded**, not read from the manifest. Constructed as
   `https://github.com/agentiapt/vela-slides/releases/tag/v${version}`. The
   manifest only carries `latest` (string) and `minSafeVersion` (string),
   both validated as semver. This eliminates path-traversal attacks where a
   poisoned `releaseUrl` like `https://github.com/agentiapt/vela-slides/../../attacker/repo`
   would pass a `startsWith` check but resolve to an attacker-controlled
   page. Even with the hardcoded pattern, the built URL is normalized via
   `new URL().href` and verified against the expected origin.

   **CSP change:** The `connect-src` directive was extended with the **exact
   manifest URL** on `raw.githubusercontent.com` — path-pinned, not a
   domain-wide grant. CSP path matching ensures XSS cannot `fetch()` from
   arbitrary paths on that domain (e.g., attacker-controlled repos). The
   fetch carries no authentication, no cookies, and sends no user data.

   **Residual risk — `unsafe-eval` compound.** With `script-src` still
   allowing `'unsafe-eval'`, an XSS exploit could theoretically read the
   manifest response. However, the path-pinned CSP means only the single
   manifest JSON file is reachable — not arbitrary GitHub content — so
   the attacker cannot use `raw.githubusercontent.com` as a stage-2 payload
   source. The long-term fix is eliminating `unsafe-eval` (see "Known gap"
   below).

   **Privacy.** The fetch leaks the user's IP address and User-Agent to
   GitHub/Fastly CDN. This is opt-outable via `checkForUpdates: false` in
   `~/.vela/config.json`.

   **Modal UI** uses `textContent`-only DOM construction (no `innerHTML`).
   No attacker-controlled text from the manifest is rendered — all modal
   copy is hardcoded. The security modal (shown when current version is
   below `minSafeVersion`) is dismissible to prevent denial-of-service via a
   poisoned manifest; the dismissal expires after 7 days.

   **Response size cap.** The fetch aborts if `Content-Length` exceeds 10 KB,
   and the response body is checked after read. This prevents memory
   exhaustion from a compromised endpoint serving a large response.

8. **Hardened runtime local server** (`runtime-patch/server_auth.py`). Every
   shipped runtime binary (Windows, Linux, macOS) is built from the one pinned
   6.4.0 source with this patch; no upstream runtime binary is packaged
   (`scripts/swap-patched-runtime.py` fails the build otherwise).
   - The native access token is not part of any HTTP response. The window
     gives it to the page through the webview's document-start script, and
     only on the app's own loopback origin. A process that can only reach the
     loopback port cannot read it.
   - A WebSocket handshake that carries an `Origin` must name the app's own
     loopback origin. HTTP requests must address a loopback `Host`; a foreign
     `Origin` is refused; responses carry
     `Cross-Origin-Resource-Policy: same-origin`. These checks are a coarse
     filter. The token stays the gate.
   - The token compare runs in constant time, and the runtime never writes
     the token to disk.
   - **Gatekeeper integrity.** The runtime starts the gatekeeper only if its
     SHA256 is in the embedded config (`scripts/pin-extension-hash.py` writes
     the list at build time). A missing list, an unreadable file or a mismatch
     means the gatekeeper does not start, and local AI is off. Limits: the
     check does not stop a writer that races the start, and it does not protect
     the main binary. It is defense in depth against a changed or replaced
     gatekeeper file, not a substitute for a signed installation.
   - Not covered yet: the native side does not confine `filesystem.*` paths
     (the page-side guard of layer 3 does that). Window mode only: this
     runtime gives no token to browser, chrome or cloud mode.
   - Development runs (`scripts/run.sh`, `scripts/build.sh`) use the upstream
     runtime, without this layer. Do not distribute their output.

## Native connection recovery (sleep / hibernate)

After sleep, hibernate or a network change, the WebSocket to the Neutralino
runtime can drop. The pinned client (v6.9.0) opens this socket once, at
startup, and never opens another. Without a fix, native calls wait forever and
saves stop with no error. The shell adds a small reconnecting layer under the
pinned client:

- **Window mode only.** The layer installs its hook only when the runtime
  reports the shipped `window` mode. In that mode the runtime and the webview
  are one process, so no other program can take the port while the page lives.
  In any other mode there is no hook and the shell keeps the old behaviour (no
  reconnect).
- **Same URL only.** During `Neutralino.init()` only, the shell captures the one
  runtime socket whose URL has the exact runtime shape, and opens a new socket
  to that same URL when the old one drops. Any other WebSocket is passed
  through unchanged. The hook is removed right after init, so it never sees
  later sockets.
- **No new capability.** No native method is added. The `nativeAllowList`, the
  CSP and `fs-guard` are unchanged. The pinned client file is unchanged, and
  its checksum control still applies. The liveness check after a wake is
  `Neutralino.extensions.getStats()` (not `filesystem.getStats`). It is
  already in the allowlist and it does not touch the disk. But the runtime
  answers native calls one at a time, so the check can wait in the runtime's
  queue behind a slow disk call. Its time limit (20 s) is therefore longer than
  the time limit of one deck save call (15 s). Any answer counts as alive; only
  no answer within the time limit counts as a dead socket. A time-out for a
  socket that was already replaced does not drop the new socket.
- **Token.** The connect token stays inside the closure. The shell code does
  not log it, store it, or put the URL in an error or a status message. The
  webview developer tools can show the socket URL, which holds the token; the
  shipped config disables the inspector (`enableInspector: false`).
- **No invented results.** The layer never settles a native call itself. A call
  that was in flight on a dropped socket stays unsettled, as in the pinned
  client without the layer. The deck save path puts its own time limit on each
  native call and retries; it never reports a success it did not receive.
- **Disk content is untrusted on resync.** When the connection returns, the
  shell re-reads the open deck file. The read passes a size limit (the same
  limit as an outside change seen by the file watcher), a regular-file check,
  a JSON parse with a deck-shape check, and then the app sanitizer. Its content
  is never run. A file that fails a check is not loaded. If Vela has unsaved
  edits at that time, it does not write them blind: saves stay held and Vela
  re-reads the file later, until a read completes or the user opens another
  deck. If the file is missing, Vela does not make it again on its own: the
  conflict dialog asks the user first.
- **Outside changes.** If the file changed on disk and Vela has no unsaved
  edits, Vela loads the file. If both changed, saves pause and a dialog asks the
  user to choose. The dialog is shell chrome: a native modal dialog above all
  app content where the webview supports it, else an element above every
  z-index. Its styles key on an attribute that deck content cannot carry, not
  on an id. It shows the file name as plain text only, and no key reaches the
  app while it is open. Both versions are kept. The other version is written to
  a new `<deck>.conflict-<timestamp>.vela` file next to the deck, and is read
  back before the chosen version replaces the deck. Only a file that parses as
  a deck is copied.
- **Copy name checks and their limit.** A copy name is used only when the
  runtime reports no entry at that path and the folder listing has no entry
  with that name (any type, case-insensitive). The native file API has no
  exclusive-create mode and no option to refuse a link. The name check and the
  write are not one atomic step; a local process with write access to the deck
  folder can race them. This is the same trust level as
  the deck file itself: such a process can already change the deck.
- **Keep editing.** If a choice fails (for example, the disk cannot be read),
  the dialog shows a third button, "Keep editing (saves stay paused)". It
  closes the dialog with saves still paused, so a disk that stays unreadable
  cannot trap the user. The user can still copy or export the deck. Vela shows
  the dialog again at the next resync or Retry.
- **Held edits block a deck switch.** While edits wait for the connection, or
  while a conflict is open, Vela refuses to open another deck, create a new
  deck or change the folder ("Unsaved changes are waiting to save"). This keeps
  a held edit from being dropped or written into a different file.
- **Honest failure.** If the native process itself is frozen or has exited, the
  webview cannot repair it. The save status stays "Reconnecting", the edits
  stay pending in memory, and reconnect attempts continue. If this persists,
  the user must restart the app. Pending edits are not reported as saved.

### Manual smoke test (Windows)

No Neutralino runtime runs in CI. Run these steps on Windows before a release
that changes the desktop shell:

1. Open a deck, edit a slide, and wait for "saved". Check the file on disk.
2. Put the PC to sleep and wake it. Repeat 3 times. After each wake, edit a
   slide, wait for "saved", and check the file on disk.
3. Hibernate the PC and resume it. Repeat 3 times. Run the same check as step 2.
4. While Vela is open, edit the deck in a second editor. Confirm that Vela
   reloads the outside change after a sleep and after a hibernate.
5. Conflict case. The PC cannot run Vela or the second editor while it sleeps,
   so make both changes in the short time after a wake, before Vela has
   reconnected and re-read the file. Wake the PC, at once make an edit in Vela,
   and then save a change to the same file in the second editor while the save
   status still shows "Reconnecting" (or within about one second). If Vela
   reconnects first, the case does not occur; repeat it. Confirm that the "File
   changed on disk" dialog appears. Repeat the case for both choices:
   - "Keep my Vela version": confirm that a `<deck>.conflict-<timestamp>.vela`
     file appears next to the deck, that it holds the other (disk) version, and
     that the deck shows your version.
   - "Load the file version": confirm that the copy holds your version and that
     the deck shows the disk version.
6. Confirm that the window stays responsive after each wake. Confirm that
   Escape and Ctrl+O do nothing while the dialog is open, and that keys typed
   while it is open do not change the deck.

## Known gap / path to strict CSP

`script-src` still allows `'unsafe-inline'` and `'unsafe-eval'` because the
desktop boot (`nl-boot.js`) fetches `vela.jsx` and transpiles it with Babel
**at runtime**, then evaluates the result, and `index.html` contains inline
`<script>` blocks.

The strongest containment — `script-src 'self'` (which would neutralize *all*
injected `<script>` / `on*=` / `javascript:` execution before it could reach
the native bridge) — requires:

1. **Pre-transpile `vela.jsx` at build time** (Node-side Babel, as the E2E
   harness already does) and ship plain JS, dropping the runtime Babel +
   `eval`.
2. **Move the inline `<script>` blocks** in `index.html` into separate `.js`
   files served from the document root.

After both, `'unsafe-inline'`/`'unsafe-eval'` can be dropped from
`script-src`. This is a build-pipeline change tracked as future work.

## When changing any of the above

There is **no Neutralino runtime in CI**, so changes to the CSP, the
`nativeAllowList`, or the boot scripts require a manual **desktop smoke
test** — in particular confirm the native bridge still connects (deck
load/save, folder picker, agent availability) under the current CSP.
