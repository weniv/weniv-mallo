// weniv mallo의 손. 표준 입력에서 한 줄에 JSON 하나({id, tool, args})를 받아 실행하고, 표준 출력에 한 줄로 답한다.
// 네트워크를 쓰지 않는다. 안전 검사는 앱(desktop/main/safety.cjs)이 하고, 이 프로그램은 앱만 띄운다.
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::sync::{Arc, Mutex};

/// 파일 하나를 클립보드에 '복사한 파일'로 올린다 (탐색기에서 Ctrl+C를 누른 것과 같다). 파일은 열지 않는다.
mod files {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(owner: *mut c_void) -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, memory: *mut c_void) -> *mut c_void;
        fn CloseClipboard() -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(flags: u32, size: usize) -> *mut c_void;
        fn GlobalLock(memory: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(memory: *mut c_void) -> i32;
        fn GlobalFree(memory: *mut c_void) -> *mut c_void;
    }
    const CF_HDROP: u32 = 15;
    const GMEM_MOVEABLE: u32 = 2;
    /// DROPFILES 머리: 목록이 시작하는 자리, 놓은 점(x, y), 창 밖 여부, 글자가 UTF-16인지
    const HEAD: [u32; 5] = [20, 0, 0, 0, 1];

    pub fn copy(path: &str) -> Result<(), String> {
        let mut bytes: Vec<u8> = HEAD.iter().flat_map(|value| value.to_le_bytes()).collect();
        // 이름 하나, 그 끝의 0, 목록 끝의 0
        bytes.extend(std::ffi::OsStr::new(path).encode_wide().chain([0, 0]).flat_map(|unit| unit.to_le_bytes()));
        unsafe {
            let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
            let at = if memory.is_null() { memory } else { GlobalLock(memory) };
            if at.is_null() {
                return Err("메모리를 얻지 못했어요.".into());
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), at.cast(), bytes.len());
            GlobalUnlock(memory);
            // 다른 프로그램이 클립보드를 쓰고 있으면 잠깐 기다린다
            let mut open = false;
            for _ in 0..20 {
                open = OpenClipboard(std::ptr::null_mut()) != 0;
                if open {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            let set = open && EmptyClipboard() != 0 && !SetClipboardData(CF_HDROP, memory).is_null();
            if open {
                CloseClipboard();
            }
            if set {
                return Ok(());
            }
            GlobalFree(memory);
            Err("클립보드를 쓰지 못했어요.".into())
        }
    }
}

fn say(out: &Mutex<std::io::Stdout>, value: Value) {
    let mut out = out.lock().unwrap();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}

fn main() {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .on_thread_start(|| {
            let _ = platform_windows::dpi::use_per_monitor_v2_for_current_thread();
        })
        .build()
        .expect("runtime");
    let _ = platform_windows::dpi::use_per_monitor_v2_for_current_thread();
    let registry = Arc::new(platform_windows::register_tools());
    registry.init_self_weak();
    let out = Arc::new(Mutex::new(std::io::stdout()));
    say(&out, json!({"ready": true, "tools": registry.tools_list()}));

    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
        let id = message["id"].clone();
        let Some(tool) = message["tool"].as_str().map(str::to_owned) else { continue };
        let args = message.get("args").cloned().unwrap_or_else(|| json!({}));
        if tool == "copy_file" {
            let done = files::copy(args["path"].as_str().unwrap_or_default());
            let text = done.as_ref().err().cloned().unwrap_or_default();
            say(&out, json!({"id": id, "result": {"isError": done.is_err(), "content": [{"type": "text", "text": text}]}}));
            continue;
        }
        let (registry, out) = (registry.clone(), out.clone());
        runtime.spawn(async move {
            let result = registry.invoke(&tool, args).await;
            let value = serde_json::to_value(&result).unwrap_or(Value::Null);
            say(&out, json!({"id": id, "result": value}));
        });
    }
    // 앱이 꺼지면(입력이 닫히면) 바로 끝낸다. 남은 동작을 이어서 하지 않는다.
    std::process::exit(0);
}
