use serde::Serialize;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{ipc::Channel, Manager, State};

const KEYRING_SERVICE: &str = "com.personalagent.relaydesk";
const KEYRING_USER: &str = "relayrouter-api-key";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeStreamEvent {
    event: String,
    text: Option<String>,
    model: Option<String>,
    usage: Option<Value>,
    error: Option<String>,
    data: Option<Value>,
}

fn credential_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|error| format!("Could not access the operating system credential store: {error}"))
}

fn saved_api_key() -> Option<String> {
    credential_entry().ok()?.get_password().ok()
}

static REQUEST_ID: AtomicU64 = AtomicU64::new(1);

struct RuntimeProcess {
    child: Child,
    input: Arc<Mutex<Option<ChildStdin>>>,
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
            input: Arc::new(Mutex::new(Some(input))),
            output: BufReader::new(output),
        };
        process.request("runtime.health", json!({}))?;
        if let Some(api_key) = saved_api_key() {
            process.request("provider.credential.set", json!({ "apiKey": api_key }))?;
        }
        process.request("app.log", json!({ "eventType": "app.runtime.started", "summary": "Local runtime connected" }))?;
        Ok(process)
    }

    fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let id = REQUEST_ID.fetch_add(1, Ordering::Relaxed);
        let request = json!({ "id": id, "method": method, "params": params });
        let mut input_guard = self.input.lock().map_err(|_| "Runtime input lock is poisoned")?;
        let input = input_guard.as_mut().ok_or("Local runtime stdin is closed")?;
        serde_json::to_writer(&mut *input, &request)
            .map_err(|error| format!("Could not encode runtime request: {error}"))?;
        input.write_all(b"\n").and_then(|_| input.flush())
            .map_err(|error| format!("Could not send request to local runtime: {error}"))?;
        drop(input_guard);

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

    fn stream_request(
        &mut self,
        method: &str,
        params: Value,
        on_event: Channel<RuntimeStreamEvent>,
    ) -> Result<Value, String> {
        let id = REQUEST_ID.fetch_add(1, Ordering::Relaxed);
        let request = json!({ "id": id, "method": method, "params": params });
        let mut input_guard = self.input.lock().map_err(|_| "Runtime input lock is poisoned")?;
        let input = input_guard.as_mut().ok_or("Runtime stdin is closed")?;
        serde_json::to_writer(&mut *input, &request)
            .map_err(|error| format!("Could not encode streaming request: {error}"))?;
        input.write_all(b"\n").and_then(|_| input.flush())
            .map_err(|error| format!("Could not send streaming request: {error}"))?;
        drop(input_guard);

        loop {
            let mut line = String::new();
            let bytes = self.output.read_line(&mut line)
                .map_err(|error| format!("Could not read streaming response: {error}"))?;
            if bytes == 0 {
                return Err("Local runtime closed its output during the streaming response".to_string());
            }
            let response: Value = serde_json::from_str(&line)
                .map_err(|error| format!("Runtime returned invalid streaming JSON: {error}"))?;
            if response.get("id").and_then(Value::as_u64) != Some(id) {
                // Fire-and-forget control requests (for example agent.cancel) may complete
                // while this long-running stream is active. Their response is intentionally ignored.
                continue;
            }
            if let Some(event_name) = response.get("event").and_then(Value::as_str) {
                let data = response.get("data").cloned().unwrap_or(Value::Null);
                if event_name == "delta" {
                    let text = data.get("text").and_then(Value::as_str).map(str::to_string);
                    if let Some(text) = text {
                        on_event.send(RuntimeStreamEvent { event: "delta".to_string(), text: Some(text), model: None, usage: None, error: None, data: Some(data) })
                            .map_err(|error| format!("Could not deliver chat stream event: {error}"))?;
                    }
                } else if event_name == "agent.event" {
                    let event = data.get("type").and_then(Value::as_str).unwrap_or("agent.event").to_string();
                    let text = data.get("text").and_then(Value::as_str).map(str::to_string);
                    let error = data.get("error").and_then(Value::as_str).map(str::to_string);
                    on_event.send(RuntimeStreamEvent { event, text, model: None, usage: None, error, data: Some(data) })
                        .map_err(|error| format!("Could not deliver agent event: {error}"))?;
                }
                continue;
            }
            if response.get("ok").and_then(Value::as_bool) != Some(true) {
                let message = response.pointer("/error/message").and_then(Value::as_str)
                    .unwrap_or("Provider streaming request failed").to_string();
                let _ = on_event.send(RuntimeStreamEvent { event: "error".to_string(), text: None, model: None, usage: None, error: Some(message.clone()), data: None });
                return Err(message);
            }
            let result = response.get("result").cloned().unwrap_or(Value::Null);
            let model = result.get("model").and_then(Value::as_str).map(str::to_string);
            let usage = result.get("usage").cloned();
            on_event.send(RuntimeStreamEvent { event: "done".to_string(), text: None, model, usage, error: None, data: None })
                .map_err(|error| format!("Could not finish chat stream: {error}"))?;
            return Ok(result);
        }
    }
}

impl Drop for RuntimeProcess {
    fn drop(&mut self) {
        // Closing stdin lets the Node process flush its log and close SQLite cleanly.
        if let Ok(mut input) = self.input.lock() { input.take(); }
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

struct RuntimeState {
    process: Mutex<RuntimeProcess>,
    input: Arc<Mutex<Option<ChildStdin>>>,
}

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
        .process
        .lock()
        .map_err(|_| "Runtime lock is poisoned".to_string())?;
    runtime.request(&method, params.unwrap_or_else(|| json!({})))
}

#[tauri::command]
fn runtime_stream_request(
    state: State<'_, RuntimeState>,
    method: String,
    params: Option<Value>,
    on_event: Channel<RuntimeStreamEvent>,
) -> Result<Value, String> {
    let mut runtime = state.process.lock().map_err(|_| "Runtime lock is poisoned".to_string())?;
    runtime.stream_request(&method, params.unwrap_or_else(|| json!({})), on_event)
}

#[tauri::command]
fn agent_cancel(state: State<'_, RuntimeState>, run_id: String) -> Result<(), String> {
    let id = REQUEST_ID.fetch_add(1, Ordering::Relaxed);
    let request = json!({ "id": id, "method": "agent.cancel", "params": { "runId": run_id } });
    let mut guard = state.input.lock().map_err(|_| "Runtime input lock is poisoned")?;
    let input = guard.as_mut().ok_or("Local runtime stdin is closed")?;
    serde_json::to_writer(&mut *input, &request).map_err(|error| format!("Could not encode cancel request: {error}"))?;
    input.write_all(b"\n").and_then(|_| input.flush()).map_err(|error| format!("Could not send cancel request: {error}"))?;
    Ok(())
}

#[tauri::command]
fn provider_credential_status() -> bool {
    saved_api_key().is_some()
}

#[tauri::command]
fn provider_save_api_key(state: State<'_, RuntimeState>, api_key: String) -> Result<(), String> {
    let api_key = api_key.trim();
    if api_key.len() < 8 || api_key.len() > 4096 {
        return Err("API key must contain between 8 and 4,096 characters".to_string());
    }
    credential_entry()?.set_password(api_key)
        .map_err(|error| format!("Could not save API key to the OS credential store: {error}"))?;
    let mut runtime = state.process.lock().map_err(|_| "Runtime lock is poisoned".to_string())?;
    runtime.request("provider.credential.set", json!({ "apiKey": api_key }))?;
    Ok(())
}

#[tauri::command]
fn provider_delete_api_key(state: State<'_, RuntimeState>) -> Result<(), String> {
    let entry = credential_entry()?;
    let _ = entry.delete_credential();
    let mut runtime = state.process.lock().map_err(|_| "Runtime lock is poisoned".to_string())?;
    runtime.request("provider.credential.clear", json!({}))?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let runtime = RuntimeProcess::spawn(app.handle(), &data_dir)
                .map_err(std::io::Error::other)?;
            let input = Arc::clone(&runtime.input);
            app.manage(RuntimeState { process: Mutex::new(runtime), input });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            runtime_request,
            runtime_stream_request,
            agent_cancel,
            provider_credential_status,
            provider_save_api_key,
            provider_delete_api_key
        ])
        .run(tauri::generate_context!())
        .expect("error while running RelayDesk desktop application");
}
