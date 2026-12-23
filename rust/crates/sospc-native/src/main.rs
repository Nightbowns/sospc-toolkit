use serde::{Deserialize, Serialize};
use serde_json::Value;
use sospc_core::input::{execute_input_command, init_dpi_awareness, InputCommand};
use sospc_core::lan::scan_lan_subnet;
use sospc_core::scanner::{ProgressEvent, ScanSession, SummaryPayload};
use std::env;
use std::io::{self, BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ScanRequest {
    Cancel,
    #[serde(rename_all = "camelCase")]
    GetChildren {
        request_id: u64,
        path: String,
    },
    #[serde(rename_all = "camelCase")]
    InspectFolder {
        request_id: u64,
        path: String,
    },
    #[serde(rename_all = "camelCase")]
    Search {
        request_id: u64,
        #[serde(default)]
        query: String,
        #[serde(default)]
        min_size_bytes: u64,
        #[serde(default = "default_category")]
        category_filter: String,
    },
    #[serde(rename_all = "camelCase")]
    RemoveNode {
        request_id: u64,
        path: String,
    },
}

fn default_category() -> String {
    "all".to_string()
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum OutboundMessage<'a> {
    Progress {
        #[serde(flatten)]
        event: &'a ProgressEvent,
    },
    Complete {
        summary: &'a SummaryPayload,
    },
    Response {
        #[serde(rename = "requestId")]
        request_id: u64,
        data: Value,
    },
    Error {
        message: String,
    },
}

fn emit_json(stdout_lock: &Mutex<io::Stdout>, msg: &OutboundMessage<'_>) {
    if let Ok(line) = serde_json::to_string(msg) {
        if let Ok(mut out) = stdout_lock.lock() {
            let _ = writeln!(out, "{}", line);
            let _ = out.flush();
        }
    }
}

fn run_input_daemon() {
    init_dpi_awareness();
    {
        let mut out = io::stdout().lock();
        let _ = writeln!(out, "READY");
        let _ = out.flush();
    }

    let stdin = io::stdin();
    for line_res in stdin.lock().lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(cmd) = serde_json::from_str::<InputCommand>(trimmed) {
            execute_input_command(&cmd);
        }
    }
}

fn run_scan_daemon(root_path: String) {
    let stdout_shared = Arc::new(Mutex::new(io::stdout()));
    let cancel_flag = Arc::new(AtomicBool::new(false));

    let (query_tx, query_rx) = mpsc::channel::<ScanRequest>();

    // Spawn stdin reader immediately so `cancel` works while scan is still running
    let cancel_for_stdin = cancel_flag.clone();
    thread::spawn(move || {
        let stdin = io::stdin();
        for line_res in stdin.lock().lines() {
            let line = match line_res {
                Ok(l) => l,
                Err(_) => break,
            };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(req) = serde_json::from_str::<ScanRequest>(trimmed) {
                match req {
                    ScanRequest::Cancel => {
                        cancel_for_stdin.store(true, Ordering::Relaxed);
                    }
                    other => {
                        if query_tx.send(other).is_err() {
                            break;
                        }
                    }
                }
            }
        }
        // When stdin closes (Electron terminates worker or exits), exit cleanly
        std::process::exit(0);
    });

    let stdout_for_progress = stdout_shared.clone();
    let mut session = ScanSession::execute(&root_path, cancel_flag, move |ev| {
        emit_json(&stdout_for_progress, &OutboundMessage::Progress { event: &ev });
    });

    let summary = session.build_summary();
    emit_json(&stdout_shared, &OutboundMessage::Complete { summary: &summary });

    // Serve interactive tree queries in memory (<1ms response time)
    while let Ok(req) = query_rx.recv() {
        match req {
            ScanRequest::Cancel => {}
            ScanRequest::GetChildren { request_id, path } => {
                let data = serde_json::to_value(session.get_children(&path)).unwrap_or(Value::Null);
                emit_json(
                    &stdout_shared,
                    &OutboundMessage::Response { request_id, data },
                );
            }
            ScanRequest::InspectFolder { request_id, path } => {
                let data =
                    serde_json::to_value(session.inspect_folder(&path)).unwrap_or(Value::Null);
                emit_json(
                    &stdout_shared,
                    &OutboundMessage::Response { request_id, data },
                );
            }
            ScanRequest::Search {
                request_id,
                query,
                min_size_bytes,
                category_filter,
            } => {
                let data = serde_json::to_value(session.search(
                    &query,
                    min_size_bytes,
                    &category_filter,
                ))
                .unwrap_or(Value::Null);
                emit_json(
                    &stdout_shared,
                    &OutboundMessage::Response { request_id, data },
                );
            }
            ScanRequest::RemoveNode { request_id, path } => {
                let data =
                    serde_json::to_value(session.remove_node(&path)).unwrap_or(Value::Null);
                emit_json(
                    &stdout_shared,
                    &OutboundMessage::Response { request_id, data },
                );
            }
        }
    }
}

fn main() {
    let mut args = env::args().skip(1);
    match args.next().as_deref() {
        Some("input") => run_input_daemon(),
        Some("scan") => {
            if let Some(root_path) = args.next() {
                run_scan_daemon(root_path);
            } else {
                let out = Mutex::new(io::stdout());
                emit_json(
                    &out,
                    &OutboundMessage::Error {
                        message: "Falta ruta raíz para escanear (sospc-native scan <ruta>)"
                            .to_string(),
                    },
                );
                std::process::exit(1);
            }
        }
        Some("lan-scan") => {
            if let Some(local_ip) = args.next() {
                match scan_lan_subnet(&local_ip) {
                    Ok(report) => {
                        if let Ok(json) = serde_json::to_string(&report) {
                            println!("{}", json);
                        }
                    }
                    Err(err_msg) => {
                        eprintln!("{}", err_msg);
                        std::process::exit(1);
                    }
                }
            } else {
                eprintln!("Falta IP local (sospc-native lan-scan <ip>)");
                std::process::exit(1);
            }
        }
        Some("--version") | Some("-v") => {
            println!("sospc-native {}", env!("CARGO_PKG_VERSION"));
        }
        _ => {
            eprintln!("Uso: sospc-native <scan <ruta> | input | --version>");
            std::process::exit(1);
        }
    }
}
