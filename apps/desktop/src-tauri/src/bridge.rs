//! Bridge to the Every Free API core. The desktop app never reimplements core logic: every
//! command runs the CLI with `--json` and returns its stdout. Release builds run the standalone CLI
//! bundled in the app (a Node single executable application, Tauri sidecar); debug builds prefer the
//! repo checkout (`node dist/cli/index.js`). See docs/adr/0004-desktop-app.md.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

/// First arguments the UI may run. Anything else is rejected before a process starts.
const ALLOWED: &[&[&str]] = &[
    &["provider", "status"],
    &["provider", "test"],
    &["provider", "balance"],
    &["provider", "presets"],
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

pub fn is_allowed(args: &[String]) -> bool {
    ALLOWED.iter().any(|prefix| {
        args.len() >= prefix.len() && prefix.iter().zip(args.iter()).all(|(a, b)| a == b)
    }) && !args.iter().any(|a| a == "--json")
}

/// How the bridge starts the CLI.
#[derive(Debug, Clone, PartialEq)]
pub enum Cli {
    /// Standalone binary with Node built in (the app's sidecar, or any `EVERY_FREE_API_CLI` that is not a .js file).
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

/// The sidecar Tauri copies next to the app executable (`Every Free API.app/Contents/MacOS/every-free-api`).
pub fn sidecar_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    Some(exe.parent()?.join("every-free-api"))
}

/// The CLI checkout this app was built from.
pub fn repo_cli_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../dist/cli/index.js")
}

/// Which CLI to run. `EVERY_FREE_API_CLI` (or the old `AGENT_SWITCH_CLI`) wins (a `.js` file runs with Node, anything else directly).
/// Release builds then use the bundled sidecar, so no Node is needed; debug builds use the repo
/// checkout when it is built, so CLI changes show up without rebuilding the sidecar.
pub fn resolve_cli() -> Cli {
    pick_cli(
        env_with_legacy("EVERY_FREE_API_CLI", "AGENT_SWITCH_CLI").map(PathBuf::from),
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

/// Environment variable under its current name, else under the name from before the rename to
/// Every Free API (2026-12-10, was Agent Switch). The CLI prints the deprecation notice.
fn env_with_legacy(name: &str, legacy: &str) -> Option<std::ffi::OsString> {
    std::env::var_os(name).or_else(|| std::env::var_os(legacy))
}

/// Data dir set through the environment, same rule as the CLI: `EVERY_FREE_API_HOME`, else the deprecated `AGENT_SWITCH_HOME`.
fn data_dir_env() -> Option<PathBuf> {
    env_with_legacy("EVERY_FREE_API_HOME", "AGENT_SWITCH_HOME").map(PathBuf::from)
}

/// Every Free API data dir: the one set through the environment, else `~/.every-free-api`.
fn data_dir() -> Option<PathBuf> {
    data_dir_env().or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".every-free-api")))
}

/// The copy MCP clients run (`install` writes this path into their configs; see standalone.ts).
pub fn stable_binary_path() -> Option<PathBuf> {
    data_dir().map(|d| d.join("bin").join("every-free-api"))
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
    let tmp = dir.join(format!(".every-free-api.tmp-{}", std::process::id()));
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
    if let Some(p) = env_with_legacy("EVERY_FREE_API_NODE", "AGENT_SWITCH_NODE") {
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
pub async fn every_free_api(args: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let started = std::time::Instant::now();
        let r = run_cli(&args);
        // Command words only (e.g. "provider status"), never arguments such as queries or file paths.
        let name: Vec<&str> = args.iter().take(2).filter(|a| !a.starts_with('-') && !a.contains('/')).map(String::as_str).collect();
        let ms = started.elapsed().as_millis();
        match &r {
            Ok(_) => log::info!("cli {} ok in {ms} ms", name.join(" ")),
            Err(_) => log::warn!("cli {} failed in {ms} ms", name.join(" ")),
        }
        r
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Blocking body of `every_free_api`. Inherits the app's environment
/// (EVERY_FREE_API_HOME, CLAUDE_CONFIG_DIR, CODEX_HOME, PI_CODING_AGENT_DIR).
pub fn run_cli(args: &[String]) -> Result<String, String> {
    run_cli_with(&resolve_cli(), args)
}

pub fn run_cli_with(cli: &Cli, args: &[String]) -> Result<String, String> {
    if !is_allowed(args) {
        return Err(format!("command not allowed from the desktop app: {}", args.join(" ")));
    }
    if !cli.path().exists() {
        return Err(format!(
            "Every Free API CLI not found at {}. Run `npm run build` in the repo root or set EVERY_FREE_API_CLI.",
            cli.path().display()
        ));
    }
    let out = cli
        .command()
        .args(args)
        .arg("--json")
        .env("NO_COLOR", "1")
        .output()
        .map_err(|e| format!("could not start the Every Free API CLI: {e}"))?;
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
    fn allowlist() {
        assert!(is_allowed(&v(&["provider", "status"])));
        assert!(is_allowed(&v(&["route", "web.search", "--strategy", "lowest-cost"])));
        assert!(is_allowed(&v(&["install", "claude"])));
        assert!(is_allowed(&v(&["install", "codex", "--dry-run"])));
        assert!(!is_allowed(&v(&["install", "cursor"])));
        assert!(is_allowed(&v(&["restore", "pi", "--list"])));
        assert!(is_allowed(&v(&["restore", "codex", "--from", "/tmp/x.bak"])));
        assert!(!is_allowed(&v(&["restore", "cursor"])));
        assert!(!is_allowed(&v(&["import", "codex"])));
        assert!(!is_allowed(&v(&["provider", "add", "treg"])));
        assert!(!is_allowed(&v(&["call", "mock/echo"])));
        assert!(!is_allowed(&v(&["serve"])));
        assert!(!is_allowed(&v(&["logs", "--json"])));
        assert!(!is_allowed(&v(&[])));
    }

    #[test]
    fn picks_cli() {
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml"); // any existing file
        let gone = PathBuf::from("/nonexistent/index.js");
        let side = Some(PathBuf::from("/App/Contents/MacOS/every-free-api"));
        // Release: the bundled sidecar wins even when a repo checkout exists.
        assert_eq!(pick_cli(None, side.clone(), repo.clone(), false), Cli::Standalone(side.clone().unwrap()));
        // Debug: the repo checkout wins when built; otherwise the sidecar.
        assert!(matches!(pick_cli(None, side.clone(), repo.clone(), true), Cli::Node { .. }));
        assert_eq!(pick_cli(None, side.clone(), gone.clone(), true), Cli::Standalone(side.clone().unwrap()));
        // No sidecar (e.g. `tauri dev` before build-sidecar): repo checkout.
        assert!(matches!(pick_cli(None, None, gone.clone(), false), Cli::Node { .. }));
        // EVERY_FREE_API_CLI: .js runs with Node, anything else directly.
        assert!(matches!(pick_cli(Some("/x/index.js".into()), side.clone(), repo.clone(), false), Cli::Node { .. }));
        assert_eq!(pick_cli(Some("/x/every-free-api".into()), None, repo, true), Cli::Standalone("/x/every-free-api".into()));
    }

    #[test]
    fn sync_binary_copies_once_and_updates_on_change() {
        let dir = std::env::temp_dir().join(format!("as-sync-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("src");
        let dest = dir.join("bin").join("every-free-api");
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
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries").join("every-free-api-aarch64-apple-darwin");
        p.is_file().then_some(p)
    }

    /// Runs the real CLI through the bridge against throwaway dirs (Mock provider, offline), once with
    /// the repo checkout (`node dist/cli/index.js`) and once with the standalone sidecar, each skipped
    /// when not built. HOME, EVERY_FREE_API_HOME, CLAUDE_CONFIG_DIR, CODEX_HOME and PI_CODING_AGENT_DIR all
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
            std::env::set_var("EVERY_FREE_API_HOME", home.join("as"));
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
                let stable = home.join("as").join("bin").join("every-free-api");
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
        let _ = std::fs::remove_dir_all(&home);
    }
}
