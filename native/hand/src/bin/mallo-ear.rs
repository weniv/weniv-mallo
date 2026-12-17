// weniv mallo의 귀. 듣는 동안 켜 두고, 소리를 받을 때마다 글로 바꿔 준다 (말하는 동안 글이 바로 보이게).
// whisper.cpp(MIT)의 whisper.dll을 같은 폴더(작업 폴더)에서 읽어 쓴다. 네트워크를 쓰지 않고, 소리를 파일로 남기지 않는다.
// 사용: 작업 폴더를 엔진 폴더로 두고  mallo-ear.exe <모델의 상대 경로>
//   표준 입력  {"id":1,"bytes":32000,"threads":8,"prompt":"…"}\n 뒤에 16kHz 한 줄기 16비트 소리
//   표준 출력  {"ready":true,"gpu":true} / {"id":1,"text":"…"}
use serde_json::{json, Value};
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::io::{BufRead, Read, Write};

#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryW(name: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const c_char) -> *mut c_void;
}

/// whisper.h(b5454)의 whisper_full_params 앞부분. 값 전체는 whisper.dll이 만들어 주고 여기 있는 칸만 고친다.
#[repr(C)]
struct FullParams {
    strategy: c_int,
    n_threads: c_int,
    n_max_text_ctx: c_int,
    offset_ms: c_int,
    duration_ms: c_int,
    translate: bool,
    no_context: bool,
    no_timestamps: bool,
    single_segment: bool,
    print_special: bool,
    print_progress: bool,
    print_realtime: bool,
    print_timestamps: bool,
    token_timestamps: bool,
    thold_pt: f32,
    thold_ptsum: f32,
    max_len: c_int,
    split_on_word: bool,
    max_tokens: c_int,
    debug_mode: bool,
    audio_ctx: c_int,
    tdrz_enable: bool,
    suppress_regex: *const c_char,
    initial_prompt: *const c_char,
    carry_initial_prompt: bool,
    prompt_tokens: *const i32,
    prompt_n_tokens: c_int,
    language: *const c_char,
    detect_language: bool,
}

fn library(name: &str) -> Result<*mut c_void, String> {
    let wide: Vec<u16> = std::env::current_dir().map_err(|e| e.to_string())?.join(name).to_string_lossy().encode_utf16().chain([0]).collect();
    let module = unsafe { LoadLibraryW(wide.as_ptr()) };
    if module.is_null() { Err(format!("{name}을 열지 못했어요")) } else { Ok(module) }
}

/// 함수의 꼴(F)은 whisper.h·ggml-backend.h(b5454)에 적힌 것과 같아야 한다
unsafe fn function<F: Copy>(module: *mut c_void, name: &CStr) -> Result<F, String> {
    let address = GetProcAddress(module, name.as_ptr());
    if address.is_null() { return Err(format!("{name:?}이 없어요")); }
    Ok(std::mem::transmute_copy::<*mut c_void, F>(&address))
}

fn say(value: Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}

unsafe extern "C" fn quiet(_: c_int, _: *const c_char, _: *mut c_void) {}

fn run() -> Result<(), String> {
    let model = std::env::args().nth(1).ok_or("모델이 없어요")?;
    let model = CString::new(model).map_err(|e| e.to_string())?;
    unsafe {
        // 서로 필요한 차례대로 연다
        library("ggml-base.dll")?;
        let ggml = library("ggml.dll")?;
        let whisper = library("whisper.dll")?;
        let log_set: extern "C" fn(unsafe extern "C" fn(c_int, *const c_char, *mut c_void), *mut c_void) = function(whisper, c"whisper_log_set")?;
        log_set(quiet, std::ptr::null_mut());
        let load_backends: extern "C" fn(*const c_char) = function(ggml, c"ggml_backend_load_all_from_path")?;
        load_backends(c".".as_ptr());
        let device: extern "C" fn(c_int) -> *mut c_void = function(ggml, c"ggml_backend_dev_by_type")?;
        let gpu = !device(1).is_null() || !device(2).is_null();

        // 큰 구조체를 값으로 넘기는 함수는 Windows x64에서 그 자리의 주소를 받는다. 기본값의 주소를 그대로 넘긴다.
        let context_params: extern "C" fn() -> *mut c_void = function(whisper, c"whisper_context_default_params_by_ref")?;
        let open: extern "C" fn(*const c_char, *mut c_void) -> *mut c_void = function(whisper, c"whisper_init_from_file_with_params")?;
        let full_params: extern "C" fn(c_int) -> *mut FullParams = function(whisper, c"whisper_full_default_params_by_ref")?;
        let full: extern "C" fn(*mut c_void, *mut FullParams, *const f32, c_int) -> c_int = function(whisper, c"whisper_full")?;
        let count: extern "C" fn(*mut c_void) -> c_int = function(whisper, c"whisper_full_n_segments")?;
        let segment: extern "C" fn(*mut c_void, c_int) -> *const c_char = function(whisper, c"whisper_full_get_segment_text")?;

        // 칸의 자리가 이 DLL과 맞는지 기본값으로 확인한다. 다르면 쓰지 않는다 (앱은 whisper-cli로 돌아간다)
        let params = full_params(1);
        if params.is_null() || (*params).n_max_text_ctx != 16384 || ((*params).thold_pt - 0.01).abs() > 1e-6 || (*params).language.is_null() || CStr::from_ptr((*params).language) != c"en" {
            return Err("whisper.dll의 판이 달라요".into());
        }
        let context = open(model.as_ptr(), context_params());
        if context.is_null() { return Err("모델을 열지 못했어요".into()); }
        say(json!({"ready": true, "gpu": gpu}));

        let mut input = std::io::stdin().lock();
        let mut line = String::new();
        loop {
            line.clear();
            if input.read_line(&mut line).map_err(|e| e.to_string())? == 0 { return Ok(()); }
            let message: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
            let bytes = message["bytes"].as_u64().filter(|n| *n <= 16000 * 2 * 120).ok_or("소리의 길이가 맞지 않아요")? as usize;
            let mut sound = vec![0u8; bytes];
            input.read_exact(&mut sound).map_err(|e| e.to_string())?;
            let samples: Vec<f32> = sound.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
            let prompt = CString::new(message["prompt"].as_str().unwrap_or("")).unwrap_or_default();
            (*params).n_threads = message["threads"].as_i64().unwrap_or(4).clamp(1, 16) as c_int;
            (*params).language = c"ko".as_ptr();
            (*params).initial_prompt = if prompt.is_empty() { std::ptr::null() } else { prompt.as_ptr() };
            (*params).no_context = true;
            (*params).no_timestamps = true;
            (*params).print_progress = false;
            (*params).print_timestamps = false;
            // 12초 안쪽의 말은 CPU로 할 때 계산을 절반만 한다 (모델은 늘 30초 몫을 계산한다)
            (*params).audio_ctx = if !gpu && samples.len() < 16000 * 12 { 768 } else { 0 };
            if full(context, params, samples.as_ptr(), samples.len() as c_int) != 0 {
                say(json!({"id": message["id"], "error": "글로 바꾸지 못했어요"}));
                continue;
            }
            // 한 글자가 두 조각에 걸쳐 나뉘기도 하므로 다 이은 뒤에 글로 읽는다
            let text: Vec<u8> = (0..count(context)).flat_map(|i| CStr::from_ptr(segment(context, i)).to_bytes().to_vec()).collect();
            say(json!({"id": message["id"], "text": String::from_utf8_lossy(&text)}));
        }
    }
}

fn main() {
    if let Err(error) = run() {
        say(json!({"failed": error}));
        std::process::exit(1);
    }
}
