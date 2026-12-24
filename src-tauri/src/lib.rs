use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{Manager, State};

static REQUEST_ID: AtomicU64 = AtomicU64::new(1);

struct RuntimeProcess {
    child: Child,
    input: Option<ChildStdin>,
    output: BufReader<ChildStdout>,
}

impl RuntimeProcess {
    fn spawn(app: &tauri::AppHandle, data_dir: &Path) -> Result<Self, String> {
        let (program, script) = runtime_paths(app)?;
        let mut command = Command::new(program);
        if script.extension().and_then(|extension| extension.to_str()) == Some("ts") {
            command.arg("--experimental-strip-types");
        }
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        command
            .arg(script)
            .arg("--data-dir")
            .arg(data_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        let mut child = command
            .spawn()
            .map_err(|error| format!("Could not start the local Node runtime: {error}"))?;
        let input = child.stdin.take().ok_or("Runtime stdin was not available")?;
        let output = child.stdout.take().ok_or("Runtime stdout was not available")?;

        let mut process = Self {
            child,
            input: Some(input),
            output: BufReader::new(output),
        };
        process.request("runtime.health", json!({}))?;
        process.request("app.log", json!({ "eventType": "app.runtime.started", "summary": "Local runtime connected" }))?;
        Ok(process)
    }

    fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let id = REQUEST_ID.fetch_add(1, Ordering::Relaxed);
        let request = json!({ "id": id, "method": method, "params": params });
        let input = self.input.as_mut().ok_or("Local runtime stdin is closed")?;
        serde_json::to_writer(&mut *input, &request)
            .map_err(|error| format!("Could not encode runtime request: {error}"))?;
        input
            .write_all(b"\n")
            .and_then(|_| input.flush())
            .map_err(|error| format!("Could not send request to local runtime: {error}"))?;

        let mut line = String::new();
        let bytes = self
            .output
            .read_line(&mut line)
            .map_err(|error| format!("Could not read local runtime response: {error}"))?;
        if bytes == 0 {
            let status = self.child.try_wait().ok().flatten();
            return Err(format!("Local runtime closed its output unexpectedly (status: {status:?})"));
        }

        let response: Value = serde_json::from_str(&line)
            .map_err(|error| format!("Local runtime returned invalid JSON: {error}"))?;
        if response.get("id").and_then(Value::as_u64) != Some(id) {
            return Err("Local runtime response ID did not match the request".to_string());
        }
        if response.get("ok").and_then(Value::as_bool) != Some(true) {
            return Err(response
                .pointer("/error/message")
                .and_then(Value::as_str)
                .unwrap_or("Local runtime request failed")
                .to_string());
        }
        Ok(response.get("result").cloned().unwrap_or(Value::Null))
    }
}

impl Drop for RuntimeProcess {
    fn drop(&mut self) {
        // Closing stdin lets the Node process flush its log and close SQLite cleanly.
        self.input.take();
        for _ in 0..40 {
            if self.child.try_wait().ok().flatten().is_some() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct RuntimeState(Mutex<RuntimeProcess>);

fn runtime_paths(app: &tauri::AppHandle) -> Result<(PathBuf, PathBuf), String> {
    if cfg!(debug_assertions) {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let script = manifest_dir.join("../packages/runtime/src/main.ts");
        let node = std::env::var_os("AGENT_PLATFORM_NODE").unwrap_or_else(|| "node".into());
        if !script.exists() {
            return Err(format!("Development runtime script was not found: {}", script.display()));
        }
        Ok((PathBuf::from(node), script))
    } else {
        let resource_dir = app.path().resource_dir().map_err(|error| error.to_string())?;
        let runtime_dir = resource_dir.join("runtime");
        let node = runtime_dir.join("node.exe");
        let script = runtime_dir.join("main.js");
        if !node.exists() || !script.exists() {
            return Err(format!(
                "Bundled Node runtime is incomplete. Expected {} and {}. Run scripts/prepare-runtime.ps1 before building.",
                node.display(), script.display()
            ));
        }
        Ok((node, script))
    }
}

#[tauri::command]
fn runtime_request(
    state: State<'_, RuntimeState>,
    method: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let mut runtime = state
        .0
        .lock()
        .map_err(|_| "Runtime lock is poisoned".to_string())?;
    runtime.request(&method, params.unwrap_or_else(|| json!({})))
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let runtime = RuntimeProcess::spawn(app.handle(), &data_dir)
                .map_err(std::io::Error::other)?;
            app.manage(RuntimeState(Mutex::new(runtime)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![runtime_request])
        .run(tauri::generate_context!())
        .expect("error while running RelayDesk desktop application");
}
