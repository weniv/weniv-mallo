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

/// Windows의 '파일 고르기' 창에 파일 하나를 넣고 연다. 앞으로 가져오거나 클립보드를 쓰지 않는다.
/// 주인 창을 적지 않는 프로그램(카카오톡)이 있어, 부르는 쪽은 단추를 누르기 전에 열린 창이 없는지 open으로 먼저 본다
mod picker {
    use std::ffi::{c_void, OsStr};
    use std::os::windows::ffi::OsStrExt;
    use std::time::{Duration, Instant};

    type Hwnd = *mut c_void;
    #[link(name = "user32")]
    extern "system" {
        fn FindWindowExW(parent: Hwnd, after: Hwnd, class: *const u16, title: *const u16) -> Hwnd;
        fn GetWindow(window: Hwnd, which: u32) -> Hwnd;
        fn GetWindowThreadProcessId(window: Hwnd, pid: *mut u32) -> u32;
        fn GetDlgItem(dialog: Hwnd, id: i32) -> Hwnd;
        fn IsWindow(window: Hwnd) -> i32;
        fn IsWindowVisible(window: Hwnd) -> i32;
        fn IsWindowEnabled(window: Hwnd) -> i32;
        fn PostMessageW(window: Hwnd, message: u32, wparam: usize, lparam: isize) -> i32;
        fn SendMessageTimeoutW(window: Hwnd, message: u32, wparam: usize, lparam: isize, flags: u32, ms: u32, result: *mut usize) -> isize;
    }
    const GW_OWNER: u32 = 4;
    const WM_SETTEXT: u32 = 0x000C;
    const WM_GETTEXT: u32 = 0x000D;
    const WM_COMMAND: u32 = 0x0111;
    const SMTO_ABORTIFHUNG: u32 = 2;
    const OK: usize = 1;
    const CANCEL: usize = 2;

    fn wide(text: &str) -> Vec<u16> {
        OsStr::new(text).encode_wide().chain([0]).collect()
    }
    fn wait<T>(ms: u64, mut look: impl FnMut() -> Option<T>) -> Option<T> {
        let end = Instant::now() + Duration::from_millis(ms);
        loop {
            if let Some(found) = look() {
                return Some(found);
            }
            if Instant::now() > end {
                return None;
            }
            std::thread::sleep(Duration::from_millis(80));
        }
    }
    /// 부른 창이 띄운 대화 상자와 그 안의 파일 이름 칸. 주인 창이 적혀 있으면 부른 창이어야 하고(크롬은 다른 프로세스로 띄운다),
    /// 적혀 있지 않으면 같은 프로그램이 띄운 것이어야 한다
    unsafe fn find(pid: u32, window: Hwnd) -> Option<(Hwnd, Hwnd)> {
        let none = std::ptr::null_mut();
        let class = wide("#32770");
        let mut dialog = FindWindowExW(none, none, class.as_ptr(), std::ptr::null());
        while !dialog.is_null() {
            let mut of = 0u32;
            GetWindowThreadProcessId(dialog, &mut of);
            let owner = GetWindow(dialog, GW_OWNER);
            let ours = if owner.is_null() { of == pid } else { owner == window };
            if ours && IsWindowVisible(dialog) != 0 && !GetDlgItem(dialog, OK as i32).is_null() {
                let mut at = dialog;
                for name in ["ComboBoxEx32", "ComboBox", "Edit"] {
                    at = if at.is_null() { at } else { FindWindowExW(at, none, wide(name).as_ptr(), std::ptr::null()) };
                }
                if !at.is_null() {
                    return Some((dialog, at));
                }
            }
            dialog = FindWindowExW(none, dialog, class.as_ptr(), std::ptr::null());
        }
        None
    }
    unsafe fn send(window: Hwnd, message: u32, wparam: usize, lparam: isize) -> bool {
        let mut result = 0usize;
        SendMessageTimeoutW(window, message, wparam, lparam, SMTO_ABORTIFHUNG, 3000, &mut result) != 0
    }

    pub fn open(pid: u32, window: i64) -> bool {
        unsafe { find(pid, window as isize as Hwnd).is_some() }
    }

    pub fn pick(pid: u32, window: i64, path: &str, ms: u64) -> Result<(), String> {
        unsafe {
            let window = window as isize as Hwnd;
            let (dialog, edit) = wait(ms, || find(pid, window)).ok_or("파일 고르기 창이 뜨지 않았어요.")?;
            std::thread::sleep(Duration::from_millis(250));
            let close = || PostMessageW(dialog, WM_COMMAND, CANCEL, 0);
            let text = wide(path);
            // 넣은 글을 다시 읽어 같을 때만 연다
            let mut seen = vec![0u16; text.len() + 8];
            let same = send(edit, WM_SETTEXT, 0, text.as_ptr() as isize)
                && send(edit, WM_GETTEXT, seen.len(), seen.as_mut_ptr() as isize)
                && seen[..text.len()] == text[..];
            if !same {
                close();
                return Err("파일 이름을 넣지 못했어요.".into());
            }
            PostMessageW(dialog, WM_COMMAND, OK, GetDlgItem(dialog, OK as i32) as isize);
            // 파일이 없다는 알림이 뜨면 파일 고르기 창이 잠긴 채 남는다
            if wait(8000, || (IsWindow(dialog) == 0 || IsWindowVisible(dialog) == 0).then_some(())).is_some() {
                return Ok(());
            }
            if IsWindowEnabled(dialog) != 0 {
                close();
            }
            Err("파일 고르기 창이 그 파일을 받지 않았어요. 창이 남아 있으면 사용자가 닫아야 해요.".into())
        }
    }
}

/// 주소를 열면 브라우저가 스스로 앞으로 나와, 사용자가 다른 창에 치던 글이 브라우저로 들어간다.
/// 잠깐 지켜보다가 브라우저가 앞을 가져가면 쓰던 창으로 돌려놓는다
mod stay {
    use std::ffi::c_void;
    use std::time::{Duration, Instant};

    type Handle = *mut c_void;
    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> Handle;
        fn SetForegroundWindow(window: Handle) -> i32;
        fn GetWindowThreadProcessId(window: Handle, pid: *mut u32) -> u32;
        fn AttachThreadInput(from: u32, to: u32, attach: i32) -> i32;
        fn IsWindow(window: Handle) -> i32;
        fn IsWindowVisible(window: Handle) -> i32;
        fn GetWindow(window: Handle, which: u32) -> Handle;
        fn GetWindowTextLengthW(window: Handle) -> i32;
        fn FindWindowExW(parent: Handle, after: Handle, class: *const u16, title: *const u16) -> Handle;
        fn SetWindowPos(window: Handle, after: Handle, x: i32, y: i32, w: i32, h: i32, flags: u32) -> i32;
        fn PostMessageW(window: Handle, message: u32, wparam: usize, lparam: isize) -> i32;
        fn GetWindowLongPtrW(window: Handle, index: i32) -> isize;
        fn SetWindowLongPtrW(window: Handle, index: i32, value: isize) -> isize;
        fn SetLayeredWindowAttributes(window: Handle, key: u32, alpha: u8, flags: u32) -> i32;
        fn ShowWindow(window: Handle, command: i32) -> i32;
        fn IsIconic(window: Handle) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThreadId() -> u32;
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
        fn QueryFullProcessImageNameW(process: Handle, flags: u32, name: *mut u16, size: *mut u32) -> i32;
        fn CloseHandle(handle: Handle) -> i32;
    }
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const BROWSERS: [&str; 7] = ["chrome.exe", "msedge.exe", "whale.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe"];
    const WATCH: Duration = Duration::from_millis(2500);
    /// 사용자가 직접 브라우저로 옮겨 간 것일 수 있어 여러 번 되돌리지 않는다
    const TIMES: u32 = 2;

    const GW_OWNER: u32 = 4;
    const HWND_BOTTOM: usize = 1;
    /// SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE
    const KEEP: u32 = 0x1 | 0x2 | 0x10;
    const WM_CLOSE: u32 = 0x0010;

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_LAYERED: isize = 0x80000;
    const LWA_ALPHA: u32 = 2;

    /// 크로뮴은 다른 창에 다 가려진 창의 화면을 쉬게 하고 글도 내주지 않는다. 조금이라도 비치는 창은 가려졌다고 보지 않으므로
    /// 눈에 띄지 않을 만큼(255 가운데 254) 비치게 해 둔다. 가려졌다고 판단하기 전에 해야 바로 통한다
    unsafe fn keep_awake(window: Handle) {
        let style = GetWindowLongPtrW(window, GWL_EXSTYLE);
        if style & WS_EX_LAYERED == 0 {
            SetWindowLongPtrW(window, GWL_EXSTYLE, style | WS_EX_LAYERED);
            SetLayeredWindowAttributes(window, 0, 254, LWA_ALPHA);
        }
    }

    /// 지금 떠 있는 브라우저 창들 (메뉴·말풍선처럼 주인이 있거나 이름 없는 창은 뺀다)
    unsafe fn browsers() -> Vec<usize> {
        let none = std::ptr::null_mut();
        let mut all = vec![];
        let mut at = FindWindowExW(none, none, std::ptr::null(), std::ptr::null());
        while !at.is_null() && all.len() < 500 {
            if IsWindowVisible(at) != 0 && GetWindow(at, GW_OWNER).is_null() && GetWindowTextLengthW(at) > 0 && is_browser(at) {
                all.push(at as usize);
            }
            at = FindWindowExW(none, at, std::ptr::null(), std::ptr::null());
        }
        all
    }

    /// 주소를 새 브라우저 창에 열어 맨 뒤에 둔다. 사용자가 보던 창과 탭은 그대로다. 새 창의 번호를 돌려준다 (열었지만 못 찾으면 0)
    pub fn beside(exe: &str, url: &str) -> Result<i64, String> {
        let name = exe.rsplit(['\\', '/']).next().unwrap_or_default().to_lowercase();
        if !BROWSERS.contains(&name.as_str()) || !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err("열 수 없는 브라우저나 주소예요.".into());
        }
        unsafe {
            let before = browsers();
            let user = GetForegroundWindow();
            // 표준 출력은 앱과 주고받는 길이라 물려주지 않는다
            let null = std::process::Stdio::null;
            std::process::Command::new(exe).args(["--new-window", url]).stdin(null()).stdout(null()).stderr(null()).spawn().map_err(|error| error.to_string())?;
            let end = Instant::now() + Duration::from_secs(10);
            let mut own: Handle = std::ptr::null_mut();
            let mut settled = end;
            while Instant::now() < end.min(settled) {
                if own.is_null() {
                    if let Some(found) = browsers().into_iter().find(|window| !before.contains(window)) {
                        own = found as Handle;
                        settled = Instant::now() + Duration::from_millis(1200);
                        keep_awake(own);
                        SetWindowPos(own, HWND_BOTTOM as Handle, 0, 0, 0, 0, KEEP);
                    }
                }
                // 새 창은 스스로 앞으로 나온다. 다 뜰 때까지 지켜보며 쓰던 창을 돌려놓는다
                let now = GetForegroundWindow();
                if !own.is_null() {
                    keep_awake(own);
                }
                if !own.is_null() && now == own && now != user {
                    if !user.is_null() && IsWindow(user) != 0 {
                        give_back(user, now);
                    }
                    SetWindowPos(own, HWND_BOTTOM as Handle, 0, 0, 0, 0, KEEP);
                }
                std::thread::sleep(Duration::from_millis(8));
            }
            Ok(own as i64)
        }
    }

    const SW_SHOWNOACTIVATE: i32 = 4;
    const SW_SHOWMINNOACTIVE: i32 = 7;

    /// 최소화된 창을 활성화 없이 펴서 맨 뒤에 둔다. 최소화돼 있었으면 참. 누르기는 최소화된 창에 하면 아무 일도 없어서 이 방법으로 잠깐 펴 둔다
    pub fn restore_quiet(window: i64) -> Result<bool, String> {
        unsafe {
            let window = window as isize as Handle;
            if IsWindow(window) == 0 {
                return Err("그 창이 없어요.".into());
            }
            if IsIconic(window) == 0 {
                return Ok(false);
            }
            if GetForegroundWindow() == window {
                return Err("지금 사용자가 쓰는 창이에요.".into());
            }
            ShowWindow(window, SW_SHOWNOACTIVATE);
            SetWindowPos(window, HWND_BOTTOM as Handle, 0, 0, 0, 0, KEEP);
            // 펴지는 동안 잠깐 기다린다
            let end = Instant::now() + Duration::from_millis(1500);
            while IsIconic(window) != 0 && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(10));
            }
            if IsIconic(window) != 0 {
                return Err("창을 펴지 못했어요.".into());
            }
            Ok(true)
        }
    }

    /// 조용히 폈던 창을 다시 최소화한다 (활성화 없이). 사용자가 그 창을 쓰고 있으면 두지 않는다
    pub fn minimize_quiet(window: i64) -> bool {
        unsafe {
            let window = window as isize as Handle;
            IsWindow(window) != 0 && GetForegroundWindow() != window && ShowWindow(window, SW_SHOWMINNOACTIVE) != 0 || (IsWindow(window) != 0 && IsIconic(window) != 0)
        }
    }

    /// 앱이 열었던 창을 닫는다. 사용자가 지금 쓰고 있으면 닫지 않는다
    pub fn close(window: i64) -> bool {
        unsafe {
            let window = window as isize as Handle;
            IsWindow(window) != 0 && GetForegroundWindow() != window && is_browser(window) && PostMessageW(window, WM_CLOSE, 0, 0) != 0
        }
    }

    unsafe fn is_browser(window: Handle) -> bool {
        let mut pid = 0u32;
        GetWindowThreadProcessId(window, &mut pid);
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return false;
        }
        let mut name = [0u16; 1024];
        let mut size = name.len() as u32;
        let read = QueryFullProcessImageNameW(process, 0, name.as_mut_ptr(), &mut size) != 0;
        CloseHandle(process);
        let path = String::from_utf16_lossy(&name[..if read { size as usize } else { 0 }]).to_lowercase();
        BROWSERS.iter().any(|browser| path.ends_with(&format!("\\{browser}")))
    }
    unsafe fn give_back(window: Handle, taken: Handle) {
        let me = GetCurrentThreadId();
        let thread = GetWindowThreadProcessId(taken, std::ptr::null_mut());
        let attached = thread != 0 && thread != me && AttachThreadInput(me, thread, 1) != 0;
        SetForegroundWindow(window);
        if attached {
            AttachThreadInput(me, thread, 0);
        }
    }

    pub fn watch() {
        let user = unsafe { GetForegroundWindow() } as usize;
        if user == 0 {
            return;
        }
        std::thread::spawn(move || unsafe {
            let user = user as Handle;
            let end = Instant::now() + WATCH;
            let mut left = TIMES;
            while left > 0 && Instant::now() < end && IsWindow(user) != 0 {
                let now = GetForegroundWindow();
                if !now.is_null() && now != user && is_browser(now) {
                    give_back(user, now);
                    left -= 1;
                }
                std::thread::sleep(Duration::from_millis(8));
            }
        });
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
        let mut args = message.get("args").cloned().unwrap_or_else(|| json!({}));
        if args.as_object_mut().and_then(|all| all.remove("stay")) == Some(Value::Bool(true)) {
            stay::watch();
        }
        if tool == "copy_file" {
            let done = files::copy(args["path"].as_str().unwrap_or_default());
            let text = done.as_ref().err().cloned().unwrap_or_default();
            say(&out, json!({"id": id, "result": {"isError": done.is_err(), "content": [{"type": "text", "text": text}]}}));
            continue;
        }
        let pid = args["pid"].as_u64().unwrap_or(0) as u32;
        if tool == "picker_open" {
            say(&out, json!({"id": id, "result": {"open": picker::open(pid, args["window_id"].as_i64().unwrap_or(0))}}));
            continue;
        }
        if tool == "close_browser" {
            say(&out, json!({"id": id, "result": {"isError": !stay::close(args["window_id"].as_i64().unwrap_or(0)), "content": []}}));
            continue;
        }
        if tool == "restore_quiet" {
            let done = stay::restore_quiet(args["window_id"].as_i64().unwrap_or(0));
            let value = match done {
                Ok(was) => json!({"isError": false, "content": [], "structuredContent": {"was_minimized": was}}),
                Err(text) => json!({"isError": true, "content": [{"type": "text", "text": text}]}),
            };
            say(&out, json!({"id": id, "result": value}));
            continue;
        }
        if tool == "minimize_quiet" {
            let ok = stay::minimize_quiet(args["window_id"].as_i64().unwrap_or(0));
            say(&out, json!({"id": id, "result": {"isError": !ok, "content": []}}));
            continue;
        }
        if tool == "open_beside" {
            let out = out.clone();
            std::thread::spawn(move || {
                let value = match stay::beside(args["exe"].as_str().unwrap_or_default(), args["url"].as_str().unwrap_or_default()) {
                    Ok(window) => json!({"isError": false, "content": [], "structuredContent": {"window_id": window}}),
                    Err(text) => json!({"isError": true, "content": [{"type": "text", "text": text}]}),
                };
                say(&out, json!({"id": id, "result": value}));
            });
            continue;
        }
        if tool == "pick_file" {
            let out = out.clone();
            std::thread::spawn(move || {
                let done = picker::pick(pid, args["window_id"].as_i64().unwrap_or(0), args["path"].as_str().unwrap_or_default(), args["wait_ms"].as_u64().unwrap_or(8000));
                let text = done.as_ref().err().cloned().unwrap_or_default();
                say(&out, json!({"id": id, "result": {"isError": done.is_err(), "content": [{"type": "text", "text": text}]}}));
            });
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
