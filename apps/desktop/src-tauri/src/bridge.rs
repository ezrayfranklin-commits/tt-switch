//! Bridge to the Agent Switch core. The desktop app never reimplements core logic: every
//! command runs the built CLI (`node dist/cli/index.js <args> --json`) and returns its stdout.
//! See docs/adr/0004-desktop-app.md.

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

/// Path of the built CLI. `AGENT_SWITCH_CLI` wins; otherwise the repo checkout this app was built from.
pub fn cli_path() -> PathBuf {
    if let Ok(p) = std::env::var("AGENT_SWITCH_CLI") {
        return PathBuf::from(p);
    }
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../dist/cli/index.js")
}

/// Node binary. Apps started from Finder get a minimal PATH, so check the usual install locations.
pub fn node_path() -> PathBuf {
    if let Ok(p) = std::env::var("AGENT_SWITCH_NODE") {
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
    pub node: String,
    pub cli: String,
    pub cli_exists: bool,
    pub data_dir: Option<String>,
    pub claude_config_dir: Option<String>,
    pub codex_home: Option<String>,
    pub pi_dir: Option<String>,
}

#[tauri::command]
pub fn bridge_info() -> BridgeInfo {
    let cli = cli_path();
    BridgeInfo {
        node: node_path().display().to_string(),
        cli_exists: cli.exists(),
        cli: cli.display().to_string(),
        data_dir: std::env::var("AGENT_SWITCH_HOME").ok(),
        claude_config_dir: std::env::var("CLAUDE_CONFIG_DIR").ok(),
        codex_home: std::env::var("CODEX_HOME").ok(),
        pi_dir: std::env::var("PI_CODING_AGENT_DIR").ok(),
    }
}

/// Run one allowed CLI command with `--json` and return stdout. Errors carry the CLI's stderr
/// (already redacted by the CLI).
#[tauri::command]
pub async fn agent_switch(args: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run_cli(&args))
        .await
        .map_err(|e| e.to_string())?
}

/// Blocking body of `agent_switch`. Inherits the app's environment
/// (AGENT_SWITCH_HOME, CLAUDE_CONFIG_DIR, CODEX_HOME, PI_CODING_AGENT_DIR).
pub fn run_cli(args: &[String]) -> Result<String, String> {
    if !is_allowed(args) {
        return Err(format!("command not allowed from the desktop app: {}", args.join(" ")));
    }
    let cli = cli_path();
    if !cli.exists() {
        return Err(format!(
            "Agent Switch CLI not found at {}. Run `npm run build` in the repo root or set AGENT_SWITCH_CLI.",
            cli.display()
        ));
    }
    let out = Command::new(node_path())
        .arg(&cli)
        .args(args)
        .arg("--json")
        .env("NO_COLOR", "1")
        .output()
        .map_err(|e| format!("could not start node: {e}"))?;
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

    /// Runs the real CLI through the bridge against throwaway dirs (Mock provider, offline).
    /// HOME, AGENT_SWITCH_HOME, CLAUDE_CONFIG_DIR, CODEX_HOME and PI_CODING_AGENT_DIR all point into
    /// a temp folder, so the real ~/.claude.json, ~/.codex and ~/.pi are never touched.
    /// Skipped when the CLI has not been built (`npm run build` in the repo root).
    #[test]
    fn runs_real_cli_with_mock() {
        if !cli_path().exists() {
            eprintln!("skip: CLI not built at {}", cli_path().display());
            return;
        }
        let home = std::env::temp_dir().join(format!("as-bridge-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        // SAFETY: single-threaded test setup before any child process starts.
        for d in ["claude", "codex", "pi-agent"] {
            std::fs::create_dir_all(home.join(d)).unwrap();
        }
        unsafe {
            std::env::set_var("HOME", &home);
            std::env::set_var("AGENT_SWITCH_HOME", home.join("as"));
            std::env::set_var("CLAUDE_CONFIG_DIR", home.join("claude"));
            std::env::set_var("CODEX_HOME", home.join("codex"));
            std::env::set_var("PI_CODING_AGENT_DIR", home.join("pi-agent"));
        }
        let init = Command::new(node_path())
            .arg(cli_path())
            .args(["init", "--no-import"])
            .output()
            .unwrap();
        assert!(init.status.success(), "init failed: {}", String::from_utf8_lossy(&init.stderr));

        let status: serde_json::Value = serde_json::from_str(&run_cli(&v(&["provider", "status"])).unwrap()).unwrap();
        assert!(status.as_array().unwrap().iter().any(|p| p["kind"] == "mock"));
        let hits: serde_json::Value = serde_json::from_str(&run_cli(&v(&["search", "weather"])).unwrap()).unwrap();
        assert!(!hits["hits"].as_array().unwrap().is_empty());
        let clients: serde_json::Value = serde_json::from_str(&run_cli(&v(&["clients"])).unwrap()).unwrap();
        let ids: Vec<_> = clients.as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["claude", "codex", "pi"]);
        let json = |args: &[&str]| -> serde_json::Value { serde_json::from_str(&run_cli(&v(args)).unwrap()).unwrap() };
        for (i, id) in ["claude", "codex", "pi"].iter().enumerate() {
            let file = clients[i]["file"].as_str().unwrap().to_string();
            assert!(file.starts_with(home.to_str().unwrap()), "{id} config outside temp dir: {file}");
            assert_eq!(json(&["install", id])["changed"], true);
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
        assert!(run_cli(&v(&["call", "mock/echo"])).unwrap_err().contains("not allowed"));
        let _ = std::fs::remove_dir_all(&home);
    }
}
