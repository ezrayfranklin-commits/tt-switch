//! Bridge to the TT Switch core. The desktop app never reimplements core logic: every
//! command runs the CLI with `--json` and returns its stdout. Release builds run the standalone CLI
//! bundled in the app (a Node single executable application, Tauri sidecar); debug builds prefer the
//! repo checkout (`node dist/cli/index.js`). See docs/adr/0004-desktop-app.md.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

/// First arguments the UI may run. Anything else is rejected before a process starts.
const ALLOWED: &[&[&str]] = &[
    &["provider", "status"],
    &["provider", "test"],
    &["provider", "balance"],
    &["provider", "presets"],
    &["provider", "add"],
    &["provider", "set"],
    &["provider", "remove"],
    &["provider", "tools"],
    &["init"],
    &["import", "claude"],
    &["import", "codex"],
    &["import", "pi"],
    &["describe"],
    &["config", "export"],
    &["config", "import"],
    &["clients"],
    &["install", "claude"],
    &["install", "codex"],
    &["install", "pi"],
    &["uninstall", "claude"],
    &["uninstall", "codex"],
    &["uninstall", "pi"],
    &["restore", "claude"],
    &["restore", "codex"],
    &["restore", "pi"],
    &["search"],
    &["capabilities"],
    &["route"],
    &["strategy"],
    &["budget"],
    &["logs"],
];

/// Commands that may get stdin through `tt_switch_stdin` (keys, MCP env/headers, a config file).
const STDIN_ALLOWED: &[&[&str]] = &[&["provider", "add"], &["provider", "set"], &["config", "import"]];

/// Flags that make the CLI read stdin. Only `tt_switch_stdin` may pass them.
const STDIN_FLAGS: &[&str] = &["--key-stdin", "--secrets-stdin", "--stdin"];

/// Flags that would put a secret into argv (visible in `ps`). The app sends secrets on stdin instead.
const SECRET_ARG_FLAGS: &[&str] = &["--env", "--header"];

/// Options that write somewhere other than the data dir. The app never needs them.
const DENIED_FLAGS: &[&str] = &["--out"];

fn has_prefix(args: &[String], prefixes: &[&[&str]]) -> bool {
    prefixes
        .iter()
        .any(|prefix| args.len() >= prefix.len() && prefix.iter().zip(args.iter()).all(|(a, b)| a == b))
}

/// Option name of an argument (`--env=A=B` gives `--env`).
fn flag_name(a: &str) -> &str {
    a.split_once('=').map_or(a, |(f, _)| f)
}

fn uses_flag(args: &[String], flags: &[&str]) -> bool {
    args.iter().any(|a| flags.contains(&flag_name(a)))
}

/// The trial run in the tool details: `call <provider>/<tool> --free-only [--args <json>]`, nothing else.
/// The CLI then refuses any tool whose billing is not "free" (even with paid calls authorized), so it cannot cost money.
fn is_free_only_call(args: &[String]) -> bool {
    if args.len() < 3 || args[0] != "call" || !args[1].contains('/') || args[1].starts_with('-') {
        return false;
    }
    let mut free_only = 0;
    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--free-only" => free_only += 1,
            "--args" if i + 1 < args.len() => i += 1,
            a if a.starts_with("--args=") => {}
            _ => return false,
        }
        i += 1;
    }
    free_only == 1
}

/// Allowed from `tt_switch` (no stdin): a known command, no `--json` (the bridge adds it),
/// no stdin flag (the child would read an empty stdin), no secret in argv.
pub fn is_allowed(args: &[String]) -> bool {
    (has_prefix(args, ALLOWED) || is_free_only_call(args))
        && !args.iter().any(|a| a == "--json")
        && !uses_flag(args, STDIN_FLAGS)
        && !uses_flag(args, SECRET_ARG_FLAGS)
        && !uses_flag(args, DENIED_FLAGS)
}

/// Allowed from `tt_switch_stdin`: one of the stdin commands with exactly one stdin flag.
pub fn is_allowed_stdin(args: &[String]) -> bool {
    has_prefix(args, STDIN_ALLOWED)
        && !args.iter().any(|a| a == "--json")
        && args.iter().filter(|a| STDIN_FLAGS.contains(&a.as_str())).count() == 1
        && !uses_flag(args, SECRET_ARG_FLAGS)
        && !uses_flag(args, DENIED_FLAGS)
}

/// Command words for logs (e.g. "provider set"), never arguments such as ids, queries or file paths.
fn log_name(args: &[String]) -> String {
    args.iter().take(2).filter(|a| !a.starts_with('-') && !a.contains('/')).map(String::as_str).collect::<Vec<_>>().join(" ")
}

/// How the bridge starts the CLI.
#[derive(Debug, Clone, PartialEq)]
pub enum Cli {
    /// Standalone binary with Node built in (the app's sidecar, or any `TT_SWITCH_CLI` that is not a .js file).
    Standalone(PathBuf),
    /// `node <script>`: the repo checkout during development.
    Node { node: PathBuf, script: PathBuf },
}

impl Cli {
    pub fn path(&self) -> &Path {
        match self {
            Cli::Standalone(p) => p,
            Cli::Node { script, .. } => script,
        }
    }

    pub fn command(&self) -> Command {
        match self {
            Cli::Standalone(p) => Command::new(p),
            Cli::Node { node, script } => {
                let mut c = Command::new(node);
                c.arg(script);
                c
            }
        }
    }
}

/// The sidecar Tauri copies next to the app executable (`TT Switch.app/Contents/MacOS/tt-switch`).
pub fn sidecar_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    Some(exe.parent()?.join("tt-switch"))
}

/// The CLI checkout this app was built from.
pub fn repo_cli_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../dist/cli/index.js")
}

/// Which CLI to run. `TT_SWITCH_CLI` (or the old `EVERY_FREE_API_CLI` / `AGENT_SWITCH_CLI`) wins (a `.js` file runs with Node, anything else directly).
/// Release builds then use the bundled sidecar, so no Node is needed; debug builds use the repo
/// checkout when it is built, so CLI changes show up without rebuilding the sidecar.
pub fn resolve_cli() -> Cli {
    pick_cli(
        env_setting("CLI").map(PathBuf::from),
        sidecar_path().filter(|p| p.is_file()),
        repo_cli_path(),
        cfg!(debug_assertions),
    )
}

fn pick_cli(over: Option<PathBuf>, sidecar: Option<PathBuf>, repo: PathBuf, prefer_repo: bool) -> Cli {
    let node = |script| Cli::Node { node: node_path(), script };
    if let Some(p) = over {
        return if p.extension().is_some_and(|e| e == "js") { node(p) } else { Cli::Standalone(p) };
    }
    match sidecar {
        Some(s) if !(prefer_repo && repo.exists()) => Cli::Standalone(s),
        _ => node(repo),
    }
}

/// Prefixes of the environment variables, current name first, then the names from before the
/// renames (Every Free API, before that Agent Switch; ADR 0005 and 0006). Same order as `envSetting` in fsutil.ts.
const ENV_PREFIXES: [&str; 3] = ["TT_SWITCH_", "EVERY_FREE_API_", "AGENT_SWITCH_"];

/// `TT_SWITCH_<suffix>`, else the same variable under an old name. Empty values count as unset.
/// The CLI prints the deprecation notice.
fn env_setting(suffix: &str) -> Option<std::ffi::OsString> {
    env_setting_from(|k| std::env::var_os(k), suffix)
}

fn env_setting_from(get: impl Fn(&str) -> Option<std::ffi::OsString>, suffix: &str) -> Option<std::ffi::OsString> {
    ENV_PREFIXES.iter().find_map(|p| get(&format!("{p}{suffix}")).filter(|v| !v.is_empty()))
}

/// Data dir set through the environment, same rule as the CLI: `TT_SWITCH_HOME`, else the deprecated
/// `EVERY_FREE_API_HOME`, then `AGENT_SWITCH_HOME`.
fn data_dir_env() -> Option<PathBuf> {
    env_setting("HOME").map(PathBuf::from)
}

/// TT Switch data dir: the one set through the environment, else `~/.tt-switch`.
fn data_dir() -> Option<PathBuf> {
    data_dir_env().or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".tt-switch")))
}

/// The copy MCP clients run (`install` writes this path into their configs; see standalone.ts).
pub fn stable_binary_path() -> Option<PathBuf> {
    data_dir().map(|d| d.join("bin").join("tt-switch"))
}

/// Same rule as `syncBinary` in src/clients/standalone.ts: copy when size or mtime (whole seconds) differ, via a temp
/// file and rename, bytes only (no quarantine attribute), mode 755, mtime of the source.
pub fn sync_binary(source: &Path, dest: &Path) -> std::io::Result<bool> {
    let src = fs::metadata(source)?;
    if let Ok(cur) = fs::metadata(dest) {
        let secs = |m: &fs::Metadata| m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
        if cur.len() == src.len() && secs(&cur) == secs(&src) {
            return Ok(false);
        }
    }
    let dir = dest.parent().ok_or_else(|| std::io::Error::other("no parent dir"))?;
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".tt-switch.tmp-{}", std::process::id()));
    let result = (|| {
        use std::os::unix::fs::PermissionsExt;
        let mut out = fs::File::create(&tmp)?;
        out.write_all(&fs::read(source)?)?;
        out.sync_all()?;
        out.set_permissions(fs::Permissions::from_mode(0o755))?;
        out.set_modified(src.modified()?)?;
        drop(out);
        fs::rename(&tmp, dest)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map(|_| true)
}

/// At app start: if clients were set up from an earlier app version (the stable copy exists), bring
/// that copy up to date with the bundled sidecar. Never creates it; only `install` does.
pub fn refresh_stable_binary() {
    let (Cli::Standalone(src), Some(dest)) = (resolve_cli(), stable_binary_path()) else { return };
    if !dest.exists() || src == dest {
        return;
    }
    match sync_binary(&src, &dest) {
        Ok(true) => log::info!("updated {} from the bundled CLI", dest.display()),
        Ok(false) => {}
        Err(e) => log::warn!("could not update {}: {e}", dest.display()),
    }
}

/// Node binary. Apps started from Finder get a minimal PATH, so check the usual install locations.
pub fn node_path() -> PathBuf {
    if let Some(p) = env_setting("NODE") {
        return PathBuf::from(p);
    }
    for c in ["/opt/homebrew/bin/node", "/usr/local/bin/node"] {
        if Path::new(c).exists() {
            return PathBuf::from(c);
        }
    }
    PathBuf::from("node")
}

#[derive(Serialize)]
pub struct BridgeInfo {
    /// "standalone" (bundled CLI with Node built in) or "node" (repo checkout).
    pub mode: String,
    pub node: Option<String>,
    pub cli: String,
    pub cli_exists: bool,
    pub stable_binary: Option<String>,
    pub data_dir: Option<String>,
    pub claude_config_dir: Option<String>,
    pub codex_home: Option<String>,
    pub pi_dir: Option<String>,
}

#[tauri::command]
pub fn bridge_info() -> BridgeInfo {
    let cli = resolve_cli();
    BridgeInfo {
        mode: if matches!(cli, Cli::Standalone(_)) { "standalone" } else { "node" }.into(),
        node: match &cli {
            Cli::Node { node, .. } => Some(node.display().to_string()),
            Cli::Standalone(_) => None,
        },
        cli_exists: cli.path().exists(),
        cli: cli.path().display().to_string(),
        stable_binary: stable_binary_path().map(|p| p.display().to_string()),
        data_dir: data_dir_env().map(|p| p.display().to_string()),
        claude_config_dir: std::env::var("CLAUDE_CONFIG_DIR").ok(),
        codex_home: std::env::var("CODEX_HOME").ok(),
        pi_dir: std::env::var("PI_CODING_AGENT_DIR").ok(),
    }
}

/// Run one allowed CLI command with `--json` and return stdout. Errors carry the CLI's stderr
/// (already redacted by the CLI).
#[tauri::command]
pub async fn tt_switch(args: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let started = std::time::Instant::now();
        let r = run_cli(&args);
        log_result(&args, &r, started);
        r
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Run `provider add`, `provider set` or `config import` with a secret (or a config file) on stdin.
/// The secret never goes into argv or a log line: stdin is written to the child and closed.
#[tauri::command]
pub async fn tt_switch_stdin(args: Vec<String>, stdin: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let started = std::time::Instant::now();
        let r = run_cli_stdin_with(&resolve_cli(), &args, &stdin);
        log_result(&args, &r, started);
        r
    })
    .await
    .map_err(|e| e.to_string())?
}

fn log_result(args: &[String], r: &Result<String, String>, started: std::time::Instant) {
    let ms = started.elapsed().as_millis();
    match r {
        Ok(_) => log::info!("cli {} ok in {ms} ms", log_name(args)),
        Err(_) => log::warn!("cli {} failed in {ms} ms", log_name(args)),
    }
}

/// Open the data dir (`TT_SWITCH_HOME`, else `~/.tt-switch`) in Finder. Returns its path.
#[tauri::command]
pub fn open_data_dir(app: tauri::AppHandle) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = data_dir().ok_or("HOME is not set")?;
    fs::create_dir_all(&dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    let shown = dir.display().to_string();
    app.opener().open_path(&shown, None::<&str>).map_err(|e| format!("could not open {shown}: {e}"))?;
    log::info!("opened data dir");
    Ok(shown)
}

/// File name the app may give an exported config: `tt-switch-config-<digits and dashes>.json`.
/// Nothing else, so the name can never point outside the Downloads folder.
pub fn valid_export_name(name: &str) -> bool {
    name.strip_prefix("tt-switch-config-")
        .and_then(|r| r.strip_suffix(".json"))
        .is_some_and(|stamp| !stamp.is_empty() && stamp.chars().all(|c| c.is_ascii_digit() || c == '-'))
}

/// Write the exported config as a new file (never overwrites; `-2`, `-3`... on a clash), mode 0600.
pub fn write_export(dir: &Path, name: &str, text: &str) -> Result<PathBuf, String> {
    use std::os::unix::fs::OpenOptionsExt;
    if !valid_export_name(name) {
        return Err(format!("bad export file name: {name}"));
    }
    fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    let stem = name.trim_end_matches(".json");
    for n in 1..100 {
        let file = dir.join(if n == 1 { name.to_string() } else { format!("{stem}-{n}.json") });
        match fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&file) {
            Ok(mut f) => {
                f.write_all(text.as_bytes()).map_err(|e| format!("could not write {}: {e}", file.display()))?;
                return Ok(file);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("could not write {}: {e}", file.display())),
        }
    }
    Err(format!("too many exports named {name} in {}", dir.display()))
}

/// Export config.json without keys (`config export`) into ~/Downloads/<name>. Returns the file path.
#[tauri::command]
pub async fn save_config_export(name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let text = run_cli(&["config".to_string(), "export".to_string()])?;
        let home = std::env::var_os("HOME").ok_or("HOME is not set")?;
        let file = write_export(&PathBuf::from(home).join("Downloads"), &name, &text)?;
        log::info!("config exported");
        Ok(file.display().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Blocking body of `tt_switch`. Inherits the app's environment
/// (TT_SWITCH_HOME, CLAUDE_CONFIG_DIR, CODEX_HOME, PI_CODING_AGENT_DIR).
pub fn run_cli(args: &[String]) -> Result<String, String> {
    run_cli_with(&resolve_cli(), args)
}

pub fn run_cli_with(cli: &Cli, args: &[String]) -> Result<String, String> {
    if !is_allowed(args) {
        return Err(format!("command not allowed from the desktop app: {}", log_name(args)));
    }
    check_cli(cli)?;
    let out = cli
        .command()
        .args(args)
        .arg("--json")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("could not start the TT Switch CLI: {e}"))?;
    finish(out)
}

pub fn run_cli_stdin_with(cli: &Cli, args: &[String], stdin: &str) -> Result<String, String> {
    if !is_allowed_stdin(args) {
        return Err(format!("command not allowed with stdin from the desktop app: {}", log_name(args)));
    }
    check_cli(cli)?;
    let mut child = cli
        .command()
        .args(args)
        .arg("--json")
        .env("NO_COLOR", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not start the TT Switch CLI: {e}"))?;
    // Write from another thread so a child that fills stdout first cannot deadlock us; dropping the pipe closes stdin.
    let mut pipe = child.stdin.take().ok_or("could not open the CLI's stdin")?;
    let input = stdin.as_bytes().to_vec();
    let writer = std::thread::spawn(move || pipe.write_all(&input));
    let out = child.wait_with_output().map_err(|e| format!("TT Switch CLI failed: {e}"))?;
    // A child that exits before reading everything gives a broken pipe; its own exit status explains why.
    let _ = writer.join();
    finish(out)
}

fn check_cli(cli: &Cli) -> Result<(), String> {
    if cli.path().exists() {
        return Ok(());
    }
    Err(format!(
        "TT Switch CLI not found at {}. Run `npm run build` in the repo root or set TT_SWITCH_CLI.",
        cli.path().display()
    ))
}

fn finish(out: std::process::Output) -> Result<String, String> {
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    if out.status.success() || serde_json::from_str::<serde_json::Value>(&stdout).is_ok() {
        Ok(stdout)
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if err.is_empty() { format!("exit {}", out.status) } else { err })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn env_settings_fall_back_to_old_names() {
        use std::collections::HashMap;
        use std::ffi::OsString;
        let read = |vars: &[(&str, &str)], suffix: &str| {
            let m: HashMap<String, OsString> = vars.iter().map(|(k, v)| (k.to_string(), OsString::from(v))).collect();
            env_setting_from(|k| m.get(k).cloned(), suffix)
        };
        assert_eq!(read(&[], "HOME"), None);
        assert_eq!(read(&[("AGENT_SWITCH_HOME", "/older")], "HOME"), Some("/older".into()));
        assert_eq!(read(&[("EVERY_FREE_API_HOME", "/old"), ("AGENT_SWITCH_HOME", "/older")], "HOME"), Some("/old".into()));
        assert_eq!(read(&[("TT_SWITCH_HOME", "/new"), ("EVERY_FREE_API_HOME", "/old")], "HOME"), Some("/new".into()));
        assert_eq!(read(&[("TT_SWITCH_CLI", ""), ("EVERY_FREE_API_CLI", "/x")], "CLI"), Some("/x".into()));
    }

    #[test]
    fn export_file_names_and_writes() {
        assert!(valid_export_name("tt-switch-config-2026-12-11-1530.json"));
        for bad in ["../x.json", "tt-switch-config-.json", "tt-switch-config-1/../../x.json", "tt-switch-config-1.json.sh", "config.json"] {
            assert!(!valid_export_name(bad), "{bad}");
        }
        let dir = std::env::temp_dir().join(format!("efa-export-{}", std::process::id()));
        let a = write_export(&dir, "tt-switch-config-1.json", "{}").unwrap();
        let b = write_export(&dir, "tt-switch-config-1.json", "{\"x\":1}").unwrap();
        assert_eq!(a.file_name().unwrap(), "tt-switch-config-1.json");
        assert_eq!(b.file_name().unwrap(), "tt-switch-config-1-2.json");
        assert_eq!(fs::read_to_string(&a).unwrap(), "{}");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(&b).unwrap().permissions().mode() & 0o777, 0o600);
        assert!(write_export(&dir, "../evil.json", "{}").is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn allowlist() {
        assert!(is_allowed(&v(&["provider", "status"])));
        assert!(is_allowed(&v(&["route", "web.search", "--strategy", "lowest-cost"])));
        assert!(is_allowed(&v(&["install", "claude"])));
        assert!(is_allowed(&v(&["install", "codex", "--dry-run"])));
        assert!(!is_allowed(&v(&["install", "cursor"])));
        assert!(is_allowed(&v(&["restore", "pi", "--list"])));
        assert!(is_allowed(&v(&["restore", "codex", "--from", "/tmp/x.bak"])));
        assert!(!is_allowed(&v(&["restore", "cursor"])));
        assert!(is_allowed(&v(&["import", "codex", "--only", "files", "--mark-free"])));
        assert!(!is_allowed(&v(&["import", "cursor"])));
        assert!(is_allowed(&v(&["provider", "add", "treg", "--key-env", "TREG_TOKEN"])));
        assert!(is_allowed(&v(&["provider", "set", "mock", "--disable-tool", "echo"])));
        assert!(is_allowed(&v(&["provider", "remove", "mock"])));
        assert!(is_allowed(&v(&["provider", "tools", "mock", "--refresh"])));
        assert!(is_allowed(&v(&["init", "--mock-only"])));
        assert!(is_allowed(&v(&["describe", "mock/echo"])));
        assert!(is_allowed(&v(&["logs", "summary", "--window", "day"])));
        assert!(is_allowed(&v(&["config", "export"])));
        assert!(is_allowed(&v(&["config", "import", "/tmp/cfg.json", "--dry-run"])));
        // Stdin flags only through tt_switch_stdin; secrets never in argv; no writes outside the data dir.
        assert!(!is_allowed(&v(&["provider", "set", "treg", "--key-stdin"])));
        assert!(!is_allowed(&v(&["config", "import", "--stdin"])));
        assert!(!is_allowed(&v(&["provider", "add", "mcp", "--url", "https://x", "--header", "Authorization=Bearer abc"])));
        assert!(!is_allowed(&v(&["provider", "add", "mcp", "--command", "x", "--env=TOKEN=abc"])));
        assert!(!is_allowed(&v(&["config", "export", "--out", "/tmp/x.json"])));
        assert!(!is_allowed(&v(&["config", "show"])));
        assert!(!is_allowed(&v(&["call", "mock/echo"])));
        // Trial run: only a free-only call of one tool id, with nothing but --args.
        assert!(is_allowed(&v(&["call", "mock/echo", "--free-only", "--args", "{\"text\":\"hi\"}"])));
        assert!(is_allowed(&v(&["call", "mock/echo", "--args={}", "--free-only"])));
        assert!(!is_allowed(&v(&["call", "web.search", "--free-only"])), "capabilities route to paid providers");
        assert!(!is_allowed(&v(&["call", "mock/echo", "--free-only", "--strategy", "lowest-cost"])));
        assert!(!is_allowed(&v(&["call", "mock/echo", "--free-only", "--free-only"])));
        assert!(!is_allowed(&v(&["call", "mock/echo", "--args", "--free-only"])), "--free-only swallowed as the --args value");
        assert!(!is_allowed(&v(&["call", "--free-only", "mock/echo"])));
        assert!(!is_allowed(&v(&["serve"])));
        assert!(!is_allowed(&v(&["logs", "--json"])));
        assert!(!is_allowed(&v(&[])));
    }

    #[test]
    fn stdin_allowlist() {
        assert!(is_allowed_stdin(&v(&["provider", "add", "treg", "--key-stdin"])));
        assert!(is_allowed_stdin(&v(&["provider", "set", "treg", "--key-stdin"])));
        assert!(is_allowed_stdin(&v(&["provider", "set", "files", "--secrets-stdin"])));
        assert!(is_allowed_stdin(&v(&["provider", "set", "web", "--no-allow-paid", "--secrets-stdin", "--secrets-merge"])));
        assert!(is_allowed_stdin(&v(&["config", "import", "--stdin", "--dry-run"])));
        assert!(!is_allowed_stdin(&v(&["provider", "set", "treg"])), "no stdin flag");
        assert!(!is_allowed_stdin(&v(&["provider", "add", "mcp", "--key-stdin", "--secrets-stdin"])), "two readers of one stdin");
        assert!(!is_allowed_stdin(&v(&["provider", "status", "--key-stdin"])));
        assert!(!is_allowed_stdin(&v(&["call", "mock/echo", "--stdin"])));
        assert!(!is_allowed_stdin(&v(&["provider", "add", "mcp", "--secrets-stdin", "--header", "A=b"])));
        assert!(!is_allowed_stdin(&v(&["provider", "set", "treg", "--key-stdin", "--json"])));
    }

    #[test]
    fn errors_never_echo_arguments() {
        let cli = Cli::Standalone("/nonexistent/tt-switch".into());
        let e = run_cli_with(&cli, &v(&["provider", "add", "mcp", "--header", "Authorization=Bearer sk-live-secret"])).unwrap_err();
        assert!(e.contains("not allowed") && !e.contains("sk-live-secret"), "{e}");
        let e = run_cli_stdin_with(&cli, &v(&["provider", "status"]), "sk-live-secret").unwrap_err();
        assert!(e.contains("not allowed") && !e.contains("sk-live-secret"), "{e}");
        assert_eq!(log_name(&v(&["describe", "mock/echo"])), "describe");
        assert_eq!(log_name(&v(&["provider", "set", "--key-stdin"])), "provider set");
    }

    #[test]
    fn picks_cli() {
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml"); // any existing file
        let gone = PathBuf::from("/nonexistent/index.js");
        let side = Some(PathBuf::from("/App/Contents/MacOS/tt-switch"));
        // Release: the bundled sidecar wins even when a repo checkout exists.
        assert_eq!(pick_cli(None, side.clone(), repo.clone(), false), Cli::Standalone(side.clone().unwrap()));
        // Debug: the repo checkout wins when built; otherwise the sidecar.
        assert!(matches!(pick_cli(None, side.clone(), repo.clone(), true), Cli::Node { .. }));
        assert_eq!(pick_cli(None, side.clone(), gone.clone(), true), Cli::Standalone(side.clone().unwrap()));
        // No sidecar (e.g. `tauri dev` before build-sidecar): repo checkout.
        assert!(matches!(pick_cli(None, None, gone.clone(), false), Cli::Node { .. }));
        // TT_SWITCH_CLI: .js runs with Node, anything else directly.
        assert!(matches!(pick_cli(Some("/x/index.js".into()), side.clone(), repo.clone(), false), Cli::Node { .. }));
        assert_eq!(pick_cli(Some("/x/tt-switch".into()), None, repo, true), Cli::Standalone("/x/tt-switch".into()));
    }

    #[test]
    fn sync_binary_copies_once_and_updates_on_change() {
        let dir = std::env::temp_dir().join(format!("as-sync-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("src");
        let dest = dir.join("bin").join("tt-switch");
        fs::write(&src, b"v1").unwrap();
        assert!(sync_binary(&src, &dest).unwrap());
        assert!(!sync_binary(&src, &dest).unwrap(), "same size and mtime: no copy");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(&dest).unwrap().permissions().mode() & 0o777, 0o755);
        fs::write(&src, b"v2 longer").unwrap();
        assert!(sync_binary(&src, &dest).unwrap());
        assert_eq!(fs::read(&dest).unwrap(), b"v2 longer");
        let _ = fs::remove_dir_all(&dir);
    }

    /// The sidecar built by scripts/build-sidecar.mjs (Apple silicon only, ADR 0004), if present.
    fn built_sidecar() -> Option<PathBuf> {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries").join("tt-switch-aarch64-apple-darwin");
        p.is_file().then_some(p)
    }

    /// Runs the real CLI through the bridge against throwaway dirs (Mock provider, offline), once with
    /// the repo checkout (`node dist/cli/index.js`) and once with the standalone sidecar, each skipped
    /// when not built. HOME, TT_SWITCH_HOME, CLAUDE_CONFIG_DIR, CODEX_HOME and PI_CODING_AGENT_DIR all
    /// point into a temp folder, so the real ~/.claude.json, ~/.codex and ~/.pi are never touched.
    #[test]
    fn runs_real_cli_with_mock() {
        let mut clis = vec![];
        if repo_cli_path().exists() {
            clis.push(("node", Cli::Node { node: node_path(), script: repo_cli_path() }));
        } else {
            eprintln!("skip node: CLI not built at {}", repo_cli_path().display());
        }
        match built_sidecar() {
            Some(p) => clis.push(("standalone", Cli::Standalone(p))),
            None => eprintln!("skip standalone: run node scripts/build-sidecar.mjs"),
        }
        for (name, cli) in clis {
            exercise(name, &cli);
        }
    }

    fn exercise(name: &str, cli: &Cli) {
        let home = std::env::temp_dir().join(format!("as-bridge-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        for d in ["claude", "codex", "pi-agent"] {
            std::fs::create_dir_all(home.join(d)).unwrap();
        }
        // SAFETY: the only test that changes the environment; set before its child processes start.
        unsafe {
            std::env::set_var("HOME", &home);
            std::env::set_var("TT_SWITCH_HOME", home.join("as"));
            std::env::set_var("CLAUDE_CONFIG_DIR", home.join("claude"));
            std::env::set_var("CODEX_HOME", home.join("codex"));
            std::env::set_var("PI_CODING_AGENT_DIR", home.join("pi-agent"));
        }
        let init = cli.command().args(["init", "--no-import"]).output().unwrap();
        assert!(init.status.success(), "{name} init failed: {}", String::from_utf8_lossy(&init.stderr));
        let run = |args: &[&str]| run_cli_with(cli, &v(args));
        let json = |args: &[&str]| -> serde_json::Value { serde_json::from_str(&run(args).unwrap()).unwrap() };

        let status = json(&["provider", "status"]);
        assert!(status.as_array().unwrap().iter().any(|p| p["kind"] == "mock"));
        assert!(!json(&["search", "weather"])["hits"].as_array().unwrap().is_empty());
        assert_eq!(json(&["capabilities"]).as_array().map(|a| a.is_empty()), Some(false), "{name}: built-in registry missing");
        let clients = json(&["clients"]);
        let ids: Vec<_> = clients.as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["claude", "codex", "pi"]);
        for (i, id) in ["claude", "codex", "pi"].iter().enumerate() {
            let file = clients[i]["file"].as_str().unwrap().to_string();
            assert!(file.starts_with(home.to_str().unwrap()), "{id} config outside temp dir: {file}");
            let installed = json(&["install", id]);
            assert_eq!(installed["changed"], true);
            if let Cli::Standalone(_) = cli {
                // Clients run the fixed copy in the data dir, not the app bundle or a Node.
                let stable = home.join("as").join("bin").join("tt-switch");
                assert_eq!(installed["entry"]["command"], stable.to_str().unwrap());
                assert_eq!(installed["entry"]["args"], serde_json::json!(["serve"]));
                assert!(stable.is_file());
            }
            assert_eq!(json(&["clients"])[i]["installed"], true);
            let removed = json(&["uninstall", id]);
            assert_eq!(removed["changed"], true);
            assert_eq!(json(&["clients"])[i]["installed"], false);
            let backups = json(&["restore", id, "--list"]);
            assert_eq!(backups["backups"][0], removed["backup"]);
            let from = removed["backup"].as_str().unwrap();
            assert_eq!(json(&["restore", id, "--from", from])["from"], from);
            assert_eq!(json(&["clients"])[i]["installed"], true, "{id} not back after restore");
        }
        assert!(run(&["call", "mock/echo"]).unwrap_err().contains("not allowed"));
        let tried = json(&["call", "mock/echo", "--free-only", "--args", "{\"text\":\"trial\"}"]);
        assert_eq!(tried["ok"], true, "{name}: {tried}");
        assert_eq!(tried["content"][0]["text"], "trial");
        let paid = json(&["call", "mock/image.generate", "--free-only", "--args", "{\"prompt\":\"x\"}"]);
        assert_eq!((paid["ok"].clone(), paid["blocked"].clone()), (false.into(), true.into()), "{name}: {paid}");

        // Keys go through stdin only, come back as a masked tail, and land in secrets.json (0600).
        let key = "treg_fake_bridge_key_0000c0de";
        let stdin = |args: &[&str], input: &str| -> serde_json::Value {
            serde_json::from_str(&run_cli_stdin_with(cli, &v(args), input).unwrap()).unwrap()
        };
        let added = stdin(&["provider", "add", "treg", "--key-stdin", "--endpoint", "http://127.0.0.1:9"], key);
        assert_eq!(added["provider"]["keyHint"], "••••c0de", "{name}");
        assert!(!added.to_string().contains(key));
        let secrets = home.join("as").join("secrets.json");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(&secrets).unwrap().permissions().mode() & 0o777, 0o600);
        let set = stdin(&["provider", "set", "treg", "--key-stdin"], "treg_fake_bridge_key_1111beef\n");
        assert_eq!(set["provider"]["keyHint"], "••••beef");
        let status = run(&["provider", "status"]).unwrap();
        assert!(!status.contains("treg_fake_bridge_key"), "{name}: key in status output");
        assert_eq!(json(&["provider", "set", "treg", "--clear-key"])["provider"]["keySource"], "none");
        assert_eq!(json(&["provider", "set", "mock", "--disable-tool", "echo"])["provider"]["toolPolicy"]["mode"], "denylist");
        assert_eq!(json(&["provider", "tools", "mock"])["provider"], "mock");
        assert_eq!(json(&["describe", "mock/echo"])["enabled"], false);
        assert_eq!(json(&["logs", "summary"])["window"], "month");
        let exported = run(&["config", "export"]).unwrap();
        let imported = stdin(&["config", "import", "--stdin", "--dry-run"], &exported);
        assert_eq!(imported["changed"], false, "{name}: export then import should be a no-op");
        assert_eq!(json(&["provider", "remove", "treg"])["removed"], true);
        assert!(run_cli_stdin_with(cli, &v(&["provider", "set", "mock", "--key-stdin"]), key).unwrap_err().contains("does not take an API key"));
        let _ = std::fs::remove_dir_all(&home);
    }
}
