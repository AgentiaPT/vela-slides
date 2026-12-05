// Filesystem path guard for the Neutralino shell.
//
// The webview is granted filesystem.* (to read/write decks and config). If a
// DOM-XSS ever slips past the engine's deck-JSON sanitizers, it runs in the
// same realm as this shell and could call `Neutralino.filesystem.*` directly
// to read or overwrite arbitrary files on the user's machine. This guard
// wraps those methods so every path argument must resolve inside an
// explicitly-allowed root — the user's decks folder and ~/.vela.
//
// What this guard is and is not: it wraps the client-side
// `Neutralino.filesystem.*` object only. It is enforced in the webview's
// JavaScript, not by the native runtime, so it is defense in depth and NOT a
// sandbox: script that runs in the same realm can never be reliably contained
// by it. Containment rests on the invariant that no deck value reaches a
// script context (the deck sanitizers and the CSP). The guard, together with
// the minimal nativeAllowList (no os.spawnProcess), reduces the file reach of
// a mistake in shell code and of a partial bypass; do not rely on it to stop
// same-realm script.
//
// Roots are registered at-source by the modules that own them
// (config-store → ~/.vela, deck-io → the decks folder) so a root is always
// allowed before that module touches the filesystem. install() wraps the
// native methods and must be called once, early in boot.

const roots = [];          // normalized absolute roots, no trailing slash
let installed = false;

function norm(p) {
  return String(p == null ? "" : p).replace(/\\/g, "/").replace(/\/+$/, "");
}

// A normalized path with no segment beyond the volume root would grant an
// entire drive/volume if registered as a root. POSIX "/" already normalizes
// to "" (and is rejected by the empty check); this also catches a bare Windows
// drive spec ("C:", "z:") and a UNC host with no share ("//server"). Real
// decks and ~/.vela always live in a nested folder, so refusing these costs
// nothing and stops either entry point (folder dialog or direct file open)
// from ever widening the guard to a whole volume.
function isVolumeRoot(n) {
  return n === "" || /^[a-zA-Z]:$/.test(n) || /^\/\/[^/]+$/.test(n);
}

// Beyond a bare volume root, refuse a *shallow* absolute POSIX root — a single
// top-level segment such as /etc, /usr, /home, /var, /tmp, /root. Every real
// trust root (~/.vela, a user-chosen decks folder) is nested at least two
// segments deep, so refusing single-segment roots costs nothing and shrinks the
// blast radius of the allow() widening primitive: even code that reaches allow()
// cannot register a whole system directory as a trust root. Defense in depth —
// NOT a complete boundary (same-realm JS is never fully contained; see header).
function isShallowRoot(n) {
  if (n.startsWith("/") && !n.startsWith("//")) {
    return n.split("/").filter(Boolean).length < 2;
  }
  return false;
}

// OS-critical directory subtrees that a user's decks folder or ~/.vela can never
// legitimately live in, but that an attacker reaching allow() would target for
// credential theft / persistence (ssh keys, cron, shell profiles, service units).
// Refusing these — and anything nested under them — costs the app nothing and
// caps the blast radius at depth ≥ 2 that isShallowRoot leaves open (e.g.
// /etc/cron.d). Deliberately EXCLUDES home roots (/home, /Users, /root) so a
// legitimate ~/.vela is never refused. On a non-root user the OS already denies
// these paths; this layer additionally protects a run-as-root install. Defense
// in depth — NOT a complete boundary (same-realm JS is never fully contained).
const SYSTEM_ROOTS = [
  "/etc", "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/boot",
  "/dev", "/proc", "/sys", "/run", "/var", "/srv", "/opt",
  "c:/windows", "c:/program files", "c:/program files (x86)", "c:/programdata",
];
function isSystemRoot(n) {
  const l = n.toLowerCase();
  return SYSTEM_ROOTS.some((r) => l === r || l.startsWith(r + "/"));
}

function underRoot(p) {
  const n = norm(p);
  if (!n) return false;
  // Reject any path containing a traversal segment outright — defense in
  // depth so a "<root>/../../etc/passwd" can never normalize back inside.
  if (n.split("/").includes("..")) return false;
  return roots.some((r) => n === r || n.startsWith(r + "/"));
}

function guard(method, p) {
  if (!underRoot(p)) {
    throw new Error(`[fs-guard] blocked ${method} outside allowed roots: ${norm(p)}`);
  }
}

// Methods whose FIRST argument is a path.
const ARG0 = [
  "readFile", "readBinaryFile", "writeFile", "writeBinaryFile",
  "appendFile", "appendBinaryFile", "readDirectory", "createDirectory",
  "remove", "getStats", "createWatcher",
];
// Methods whose first TWO arguments are paths (source, destination).
const ARG01 = ["move", "copy"];

export const fsGuard = {
  // Register an absolute directory as an allowed root. Idempotent. Refuses a
  // whole-volume root (see isVolumeRoot) so the guard can never be widened to a
  // full drive — the caller then fails closed (its later reads/writes are
  // blocked) rather than fanning out across the volume.
  allow(root) {
    const n = norm(root);
    if (isVolumeRoot(n) || isShallowRoot(n) || isSystemRoot(n)) {
      if (n) console.warn(`[fs-guard] refusing unsafe root: ${n}`);
      return;
    }
    if (!roots.includes(n)) roots.push(n);
  },
  roots() { return [...roots]; },
  // Wrap Neutralino.filesystem.* in place. Idempotent and safe to call before
  // any root is registered (the wrappers read `roots` at call time).
  install() {
    if (installed) return;
    if (typeof Neutralino === "undefined" || !Neutralino.filesystem) return;
    installed = true;
    const fs = Neutralino.filesystem;
    for (const m of ARG0) {
      const orig = fs[m];
      if (typeof orig !== "function") continue;
      fs[m] = function (path, ...rest) { guard(m, path); return orig.call(fs, path, ...rest); };
    }
    for (const m of ARG01) {
      const orig = fs[m];
      if (typeof orig !== "function") continue;
      fs[m] = function (a, b, ...rest) { guard(m, a); guard(m, b); return orig.call(fs, a, b, ...rest); };
    }
  },
};

// SECURITY (v13.19): freeze the exported capability so same-realm script cannot
// neutralize the guard by reassigning its methods (e.g. `fsGuard.allow = …` or
// swapping `install`). The allowlist, the `installed` flag and the guard helpers
// live in module-private closure state that the frozen surface never exposes.
Object.freeze(fsGuard);
