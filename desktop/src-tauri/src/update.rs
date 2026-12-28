// 새 버전 확인과 설치. 언제 확인할지와 보여 주는 일은 화면(ui/app/update.js)이 하고, 여기는 부탁받은 것만 한다.
// 새 버전 정보는 GitHub 릴리스의 latest.json에서 읽는다 (tauri.conf.json의 endpoints. 올리는 파일은 desktop/build.mjs가 만든다).
// 받은 파일은 pubkey와 서명이 맞을 때만 설치된다 (tauri-plugin-updater)
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

static FOUND: Mutex<Option<Update>> = Mutex::new(None);
static BUSY: AtomicBool = AtomicBool::new(false); // 설치하는 중. 두 번 눌러도 한 번만 한다

fn page(app: &AppHandle, v: Value) {
    if std::env::var_os("LYCAO_DEBUG").is_some() { eprintln!("update {v}"); }
    if let Some(w) = app.get_webview_window("main") { let _ = w.eval(format!("window.updateSay?.({v})")); }
}

// 받다가 끊긴 채 멈추면 10분 뒤에 실패로 끝낸다 (그래야 다시 누를 수 있다)
async fn look(app: &AppHandle) -> Result<Option<Update>, tauri_plugin_updater::Error> {
    app.updater_builder().timeout(Duration::from_secs(600)).build()?.check().await
}

async fn check(app: AppHandle) {
    let say = match look(&app).await {
        Ok(Some(u)) => { let v = json!({ "state": "new", "version": u.version }); *FOUND.lock().unwrap() = Some(u); v }
        Ok(None) => { *FOUND.lock().unwrap() = None; json!({ "state": "none" }) }
        Err(e) => json!({ "state": "noCheck", "text": e.to_string() }),
    };
    if !BUSY.load(Ordering::SeqCst) { page(&app, say); }
}

async fn install(app: AppHandle) {
    if BUSY.swap(true, Ordering::SeqCst) { return; }
    let found = FOUND.lock().unwrap().clone();
    let r = match found { Some(u) => Ok(Some(u)), None => look(&app).await };
    let done = match r {
        Ok(Some(u)) => {
            let (mut got, mut last) = (0u64, 101u64);
            page(&app, json!({ "state": "getting", "pct": 0 }));
            u.download_and_install(
                |n, all| {
                    got += n as u64;
                    let Some(pct) = all.filter(|a| *a > 0).map(|a| (got * 100 / a).min(100)) else { return };
                    if pct != last { last = pct; page(&app, json!({ "state": "getting", "pct": pct })); }
                },
                || page(&app, json!({ "state": "putting" })),
            ).await
        }
        Ok(None) => { BUSY.store(false, Ordering::SeqCst); return page(&app, json!({ "state": "none" })); }
        Err(e) => Err(e),
    };
    match done {
        Ok(()) => app.request_restart(), // RunEvent::Exit를 거치므로 서버도 끄고 다시 켠다
        Err(e) => { BUSY.store(false, Ordering::SeqCst); page(&app, json!({ "state": "failed", "text": e.to_string() })); }
    }
}

pub fn hear(app: &AppHandle, what: &str) {
    match what {
        "update-check" => { tauri::async_runtime::spawn(check(app.clone())); }
        "update-install" => { tauri::async_runtime::spawn(install(app.clone())); }
        _ => {}
    }
}
