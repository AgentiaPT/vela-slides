// Security-invariant tests for the Vela agent gatekeeper.
// Run: `go test ./...` from vela-neutralino/extensions/agent (stdlib only, no
// network/agents needed — the exec layer is replaced with a mock `runner`).

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestProviderAllowlist(t *testing.T) {
	for _, ok := range []string{"claude-code", "copilot-cli"} {
		if !providerAllowed(ok) {
			t.Fatalf("expected %q allowed", ok)
		}
	}
	for _, bad := range []string{"bash", "node", "../../bin/sh", "", "claude"} {
		if providerAllowed(bad) {
			t.Fatalf("expected %q rejected", bad)
		}
	}
}

func contains(s []string, v string) bool {
	for _, x := range s {
		if x == v {
			return true
		}
	}
	return false
}

func TestSendArgsClaudeDisablesAllTools(t *testing.T) {
	a := sendArgs("claude-code", "PROMPT", "", "")
	if !contains(a, "-p") {
		t.Fatal("claude must run print mode")
	}
	// Positive allowlist of NOTHING (stronger than a denylist): --tools "".
	idx := indexOf(a, "--tools")
	if idx < 0 || a[idx+1] != "" {
		t.Fatal(`claude must pass --tools "" to disable every built-in tool`)
	}
	// No MCP servers, no user/project settings (hooks/plugins/permissions).
	if !contains(a, "--strict-mcp-config") {
		t.Fatal("claude must pass --strict-mcp-config (no MCP tools)")
	}
	sIdx := indexOf(a, "--setting-sources")
	if sIdx < 0 || a[sIdx+1] != "" {
		t.Fatal(`claude must pass --setting-sources "" (no hooks/plugins/settings)`)
	}
	// With no tools there is nothing to permit — the dangerous bypass and a
	// tool-granting flag must both be absent.
	for _, bad := range []string{"--dangerously-skip-permissions", "--allow-all-tools", "--allow-tool", "--disallowed-tools"} {
		if contains(a, bad) {
			t.Fatalf("claude must not pass %s", bad)
		}
	}
	// claude takes the conversation on stdin, never as an arg.
	if contains(a, "PROMPT") {
		t.Fatal("claude prompt must not be an argv element")
	}
	// A non-empty system prompt is passed through the real --system-prompt.
	withSys := sendArgs("claude-code", "", "", "VERA_SYS")
	pIdx := indexOf(withSys, "--system-prompt")
	if pIdx < 0 || withSys[pIdx+1] != "VERA_SYS" {
		t.Fatal("claude must pass Vera's system prompt via --system-prompt")
	}
	if contains(sendArgs("claude-code", "", "", ""), "--system-prompt") {
		t.Fatal("claude --system-prompt must be absent when system is empty")
	}
}

func TestSendArgsCopilotDeniesEveryTool(t *testing.T) {
	a := sendArgs("copilot-cli", "PROMPT", "gpt-5.2", "")
	if a[0] != "-p" || a[1] != "PROMPT" {
		t.Fatal("copilot prompt must be the single -p argv element")
	}
	if !contains(a, "-s") || !contains(a, "--no-ask-user") {
		t.Fatal("copilot must run silent + no-ask-user")
	}
	for _, tool := range []string{"shell", "write", "read", "url"} {
		if !contains(a, tool) {
			t.Fatalf("copilot must --deny-tool %s", tool)
		}
	}
	if contains(a, "--allow-all-tools") || contains(a, "--allow-tool") {
		t.Fatal("copilot must never allow tools")
	}
	if !contains(a, "--model") || !contains(a, "gpt-5.2") {
		t.Fatal("copilot --model should pass through when set")
	}
	if contains(sendArgs("copilot-cli", "x", "", ""), "--model") {
		t.Fatal("copilot --model should be absent when unset")
	}
}

func indexOf(s []string, v string) int {
	for i, x := range s {
		if x == v {
			return i
		}
	}
	return -1
}

func TestResolveAgentBinRejectsMissing(t *testing.T) {
	if _, err := resolveAgentBin("vela-nonexistent-agent-xyz"); err == nil {
		t.Fatal("missing binary must be rejected")
	}
}

func TestResolveAgentBinAbsolute(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("PATHEXT / ACL semantics differ; covered on POSIX")
	}
	dir := t.TempDir() // 0700, under a sticky /tmp — accepted
	bin := filepath.Join(dir, "faux-agent")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	got, err := resolveAgentBin("faux-agent")
	if err != nil {
		t.Fatalf("expected resolution, got error: %v", err)
	}
	if !filepath.IsAbs(got) {
		t.Fatalf("resolved path must be absolute, got %q", got)
	}
	if got != bin {
		t.Fatalf("resolved %q, want %q", got, bin)
	}
}

func TestResolveAgentBinRejectsWorldWritable(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("world-writable check is POSIX-only (FileMode != NTFS ACL)")
	}
	// A world-writable binary file — any local account could rewrite it.
	dir := t.TempDir()
	bin := filepath.Join(dir, "faux-agent")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(bin, 0o777); err != nil { // set exact bits, bypassing umask
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	if _, err := resolveAgentBin("faux-agent"); err == nil {
		t.Fatal("world-writable binary must be rejected")
	}

	// A binary in a world-writable, non-sticky directory — swap-able.
	wdir := filepath.Join(t.TempDir(), "open")
	if err := os.Mkdir(wdir, 0o777); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(wdir, 0o777); err != nil { // clear any umask masking
		t.Fatal(err)
	}
	wbin := filepath.Join(wdir, "faux-agent")
	if err := os.WriteFile(wbin, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", wdir)
	if _, err := resolveAgentBin("faux-agent"); err == nil {
		t.Fatal("binary under world-writable non-sticky dir must be rejected")
	}
}

func TestSerialiseConversation(t *testing.T) {
	s := serialiseConversation("sys", []message{
		{Role: "user", Content: json.RawMessage(`"u1"`)},
		{Role: "assistant", Content: json.RawMessage(`"a1"`)},
	})
	for _, want := range []string{"<SYSTEM>", "sys", "<USER>", "u1", "<ASSISTANT>", "a1"} {
		if !strings.Contains(s, want) {
			t.Fatalf("serialised transcript missing %q", want)
		}
	}
}

func TestParseClaudeAndStripChrome(t *testing.T) {
	r := parseClaude(`{"result":"answer","model":"claude-x","total_cost_usd":0.02}`)
	if r.Text != "answer" || r.Model != "claude-x" {
		t.Fatalf("bad parse: %+v", r)
	}
	if parseClaude("not json").Text != "not json" {
		t.Fatal("claude fallback should keep raw text")
	}
	if stripChrome("\x1b[31mred\x1b[0m") != "red" {
		t.Fatal("ANSI must be stripped")
	}
	if stripChrome("see [note] here") != "see [note] here" {
		t.Fatal("bracketed words must survive")
	}
}

func TestParsePort(t *testing.T) {
	cases := map[string]string{
		`57784`:   "57784", // number form (Neutralino sends nlPort as a number)
		`"57784"`: "57784", // string form
		`0`:       "",
		`null`:    "",
		`"abc"`:   "abc",
	}
	for raw, want := range cases {
		if got := parsePort([]byte(raw)); got != want {
			t.Fatalf("parsePort(%s) = %q, want %q", raw, got, want)
		}
	}
	if parsePort(nil) != "" {
		t.Fatal("parsePort(nil) must be empty")
	}
}

func TestTokensMatch(t *testing.T) {
	if !tokensMatch("abc", "abc") {
		t.Fatal("equal tokens should match")
	}
	for _, bad := range [][2]string{{"abc", "abd"}, {"abc", "abcd"}, {"", "x"}} {
		if tokensMatch(bad[0], bad[1]) {
			t.Fatalf("%v should not match", bad)
		}
	}
}

// ── HTTP layer with a mocked agent runner ───────────────────────────────────

func TestServerAuthAndRouting(t *testing.T) {
	const token = "secret-token"
	orig := runner
	runner = func(ctx context.Context, bin string, args []string, stdin string) (string, error) {
		if bin == "claude" && contains(args, "--version") {
			return "claude 1.2.3", nil
		}
		return `{"result":"ok"}`, nil
	}
	defer func() { runner = orig }()

	const nlPort = "45999"
	ts := httptest.NewServer(newServer(token, nlPort))
	defer ts.Close()

	post := func(path, tok string, body interface{}) (int, map[string]interface{}) {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req, _ := http.NewRequest(http.MethodPost, ts.URL+path, &buf)
		if tok != "" {
			req.Header.Set("x-vela-token", tok)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out map[string]interface{}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out
	}

	if code, _ := post("/detect", "", nil); code != http.StatusUnauthorized {
		t.Fatalf("missing token must be 401, got %d", code)
	}
	if code, _ := post("/detect", "wrong", nil); code != http.StatusUnauthorized {
		t.Fatalf("wrong token must be 401, got %d", code)
	}
	if code, body := post("/detect", token, nil); code != 200 || body["providers"] == nil {
		t.Fatalf("detect failed: %d %v", code, body)
	}
	if code, body := post("/send", token, map[string]interface{}{
		"provider": "claude-code", "messages": []map[string]string{{"role": "user", "content": "hi"}},
	}); code != 200 || body["text"] != "ok" {
		t.Fatalf("send failed: %d %v", code, body)
	}
	if code, _ := post("/send", token, map[string]interface{}{"provider": "bash"}); code != http.StatusBadRequest {
		t.Fatalf("unknown provider must be 400, got %d", code)
	}

	// CORS preflight from this window's own loopback origin: OPTIONS must
	// succeed without a token, echo that exact origin (never a wildcard), and
	// advertise the custom header.
	const webOrigin = "http://localhost:" + nlPort
	optReq, _ := http.NewRequest(http.MethodOptions, ts.URL+"/detect", nil)
	optReq.Header.Set("Origin", webOrigin)
	optResp, err := http.DefaultClient.Do(optReq)
	if err != nil {
		t.Fatal(err)
	}
	optResp.Body.Close()
	if optResp.StatusCode != http.StatusNoContent {
		t.Fatalf("OPTIONS preflight must be 204, got %d", optResp.StatusCode)
	}
	if got := optResp.Header.Get("Access-Control-Allow-Origin"); got != webOrigin {
		t.Fatalf("preflight must echo the window origin, got %q", got)
	}
	if !strings.Contains(optResp.Header.Get("Access-Control-Allow-Headers"), "x-vela-token") {
		t.Fatal("preflight must allow x-vela-token header")
	}

	// A foreign browser origin must be refused outright (defense-in-depth against
	// a leaked token being replayed from another page) — even for OPTIONS.
	badReq, _ := http.NewRequest(http.MethodOptions, ts.URL+"/detect", nil)
	badReq.Header.Set("Origin", "https://evil.example")
	badResp, err := http.DefaultClient.Do(badReq)
	if err != nil {
		t.Fatal(err)
	}
	badResp.Body.Close()
	if badResp.StatusCode != http.StatusForbidden {
		t.Fatalf("foreign-origin preflight must be 403, got %d", badResp.StatusCode)
	}
	if badResp.Header.Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("foreign origin must not receive an Access-Control-Allow-Origin")
	}

	// A foreign-origin POST carrying the *correct* token is still refused by the
	// origin gate before it can reach the spawn path.
	var pb bytes.Buffer
	_ = json.NewEncoder(&pb).Encode(map[string]interface{}{"provider": "claude-code"})
	fReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/send", &pb)
	fReq.Header.Set("x-vela-token", token)
	fReq.Header.Set("Origin", "https://evil.example")
	fResp, err := http.DefaultClient.Do(fReq)
	if err != nil {
		t.Fatal(err)
	}
	fResp.Body.Close()
	if fResp.StatusCode != http.StatusForbidden {
		t.Fatalf("foreign-origin /send with valid token must be 403, got %d", fResp.StatusCode)
	}
}

func TestAllowedOrigin(t *testing.T) {
	// With the window's NL_PORT known, only that exact loopback origin passes.
	for _, ok := range []string{"http://localhost:45999", "http://127.0.0.1:45999", ""} {
		if !allowedOrigin(ok, "45999") {
			t.Fatalf("origin %q should be allowed", ok)
		}
	}
	for _, bad := range []string{
		"http://localhost:5173",       // wrong port
		"http://evil.example",         // remote host
		"https://localhost:45999",     // https, not the loopback http origin
		"http://localhost.evil.com:45999",
		"null",
	} {
		if allowedOrigin(bad, "45999") {
			t.Fatalf("origin %q should be rejected", bad)
		}
	}
	// Handshake missed (nlPort unknown): any loopback http origin is allowed,
	// every off-machine origin still rejected.
	if !allowedOrigin("http://localhost:1234", "") || !allowedOrigin("http://127.0.0.1:9", "") {
		t.Fatal("loopback origins must be allowed when nlPort is unknown")
	}
	if allowedOrigin("http://evil.example", "") {
		t.Fatal("remote origin must be rejected even when nlPort is unknown")
	}
}

// ── detect() — provider availability from the (mocked) runner ──────────────

func TestDetectProvider(t *testing.T) {
	orig := runner
	defer func() { runner = orig }()

	runner = func(ctx context.Context, bin string, args []string, stdin string) (string, error) {
		if bin == "claude" {
			return "1.2.3", nil
		}
		return "", errors.New("not found")
	}

	avail := detect(context.Background(), "claude-code")
	if avail["available"] != true || avail["version"] != "1.2.3" || avail["label"] != "Claude Code" {
		t.Fatalf("expected claude-code available with parsed version, got %+v", avail)
	}

	unavail := detect(context.Background(), "copilot-cli")
	if unavail["available"] != false || unavail["version"] != nil {
		t.Fatalf("expected copilot-cli unavailable, got %+v", unavail)
	}

	unknown := detect(context.Background(), "bash")
	if unknown["available"] != false || unknown["version"] != nil {
		t.Fatalf("expected unknown provider unavailable, got %+v", unknown)
	}
	if _, hasID := unknown["id"]; hasID {
		t.Fatal("unknown provider result must omit id/label")
	}
}

// ── execAgent — the one place a real process is created ────────────────────

func TestExecAgentBinaryNotFound(t *testing.T) {
	_, err := execAgent(context.Background(), "vela-agent-test-nonexistent-binary-xyz", nil, "")
	if err == nil || !strings.Contains(err.Error(), "agent binary not found") {
		t.Fatalf("expected 'agent binary not found' error, got %v", err)
	}
}

// trustedExecutable writes a tiny, dependency-free executable into a fresh
// t.TempDir() (created 0700 under sticky /tmp → passes checkBinaryTrusted) and
// returns its path. It exercises the real spawn path against a binary the guard
// accepts, without depending on where a system tool is installed. We can't just
// copy the toolchain `go`: CI builds it with -trimpath, so a `go` moved out of
// its GOROOT layout dies with "cannot find GOROOT". A shell script is a genuine
// exec target (the kernel honours the shebang) with no such dependency.
// checkBinaryTrusted and the process-tree teardown are POSIX-only (see
// procwatch_unix.go); on Windows the guard is a no-op and there is no shebang,
// so the real-spawn coverage is skipped there — Linux CI is the gate.
func trustedExecutable(t *testing.T, marker string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("real-subprocess exec test is POSIX-only (guard + shebang)")
	}
	p := filepath.Join(t.TempDir(), "agent")
	if err := os.WriteFile(p, []byte("#!/bin/sh\necho "+marker+"\n"), 0o755); err != nil {
		t.Fatalf("write %s: %v", p, err)
	}
	return p
}

func TestExecAgentRealSubprocess(t *testing.T) {
	// A trusted script exercises the real spawn path, not just the LookPath check.
	bin := trustedExecutable(t, "vela-agent-exec-ok")
	out, err := execAgent(context.Background(), bin, nil, "")
	if err != nil {
		t.Fatalf("execAgent failed: %v", err)
	}
	if !strings.Contains(out, "vela-agent-exec-ok") {
		t.Fatalf("unexpected output: %q", out)
	}
}

func TestExecAgentTimeout(t *testing.T) {
	bin := trustedExecutable(t, "vela-agent-exec-ok")
	ctx, cancel := context.WithTimeout(context.Background(), time.Nanosecond)
	defer cancel()
	time.Sleep(2 * time.Millisecond) // guarantee the deadline has passed
	_, err := execAgent(ctx, bin, nil, "")
	if err == nil || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("expected timeout error, got %v", err)
	}
}

// ── writeJSON ────────────────────────────────────────────────────────────

func TestWriteJSON(t *testing.T) {
	rec := httptest.NewRecorder()
	writeJSON(rec, http.StatusTeapot, map[string]interface{}{"ok": true})

	if rec.Code != http.StatusTeapot {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusTeapot)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("Content-Type = %q, want application/json", ct)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", cc)
	}
	var body map[string]interface{}
	if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
		t.Fatalf("bad json body: %v", err)
	}
	if body["ok"] != true {
		t.Fatalf("unexpected body: %+v", body)
	}
}

// ── velaDir ──────────────────────────────────────────────────────────────

func TestVelaDir(t *testing.T) {
	dir, err := velaDir()
	if err != nil {
		t.Fatalf("velaDir failed: %v", err)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(home, ".vela"); dir != want {
		t.Fatalf("velaDir() = %q, want %q", dir, want)
	}
}

// ── readNlPort — stdin handshake parsing ────────────────────────────────────

func withStdin(t *testing.T, write func(w *os.File)) {
	t.Helper()
	origStdin := os.Stdin
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	os.Stdin = r
	t.Cleanup(func() { os.Stdin = origStdin })
	go write(w)
}

func TestReadNlPortValidHandshake(t *testing.T) {
	withStdin(t, func(w *os.File) {
		_, _ = w.WriteString(`{"nlPort":57784}` + "\n")
		_ = w.Close()
	})

	port, stdinClosed := readNlPort(t.TempDir())
	if port != "57784" {
		t.Fatalf("readNlPort port = %q, want 57784", port)
	}
	select {
	case <-stdinClosed:
	case <-time.After(2 * time.Second):
		t.Fatal("stdinClosed channel never closed after pipe EOF")
	}
}

// The handshake line carries the native access token. It must never reach
// agent-ext.log, which outlives the process.
func TestReadNlPortDoesNotLogToken(t *testing.T) {
	const secret = "TEST-SECRET-VALUE-NOT-A-REAL-TOKEN"
	withStdin(t, func(w *os.File) {
		_, _ = w.WriteString(`{"nlPort":57784,"nlToken":"` + secret + `","nlConnectToken":"` + secret + `"}` + "\n")
		_ = w.Close()
	})

	dir := t.TempDir()
	t.Setenv("VELA_AGENT_LOG_DIR", dir)
	if port, _ := readNlPort(dir); port != "57784" {
		t.Fatalf("readNlPort port = %q, want 57784", port)
	}
	logged, err := os.ReadFile(filepath.Join(dir, "agent-ext.log"))
	if err != nil {
		t.Fatalf("read agent-ext.log: %v", err)
	}
	if strings.Contains(string(logged), secret) {
		t.Fatalf("agent-ext.log holds the handshake token: %q", logged)
	}
	if !strings.Contains(string(logged), `nlPort="57784"`) {
		t.Fatalf("agent-ext.log lacks the handshake outcome: %q", logged)
	}
}

func TestReadNlPortMalformedHandshake(t *testing.T) {
	withStdin(t, func(w *os.File) {
		_, _ = w.WriteString("not json\n")
		_ = w.Close()
	})

	port, _ := readNlPort(t.TempDir())
	if port != "" {
		t.Fatalf("readNlPort port = %q, want empty for a malformed handshake line", port)
	}
}
