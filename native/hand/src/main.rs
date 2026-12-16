// weniv mallo의 손. 표준 입력에서 한 줄에 JSON 하나({id, tool, args})를 받아 실행하고, 표준 출력에 한 줄로 답한다.
// 네트워크를 쓰지 않는다. 안전 검사는 앱(desktop/main/safety.cjs)이 하고, 이 프로그램은 앱만 띄운다.
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::sync::{Arc, Mutex};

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
