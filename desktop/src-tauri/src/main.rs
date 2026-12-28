// lycao 데스크톱 앱. 창·메뉴바 아이콘·링크 열기·알림·업데이트만 맡는다.
// 서버를 켜고 지키는 일은 내장 Node로 돌리는 desktop/host.mjs(lib/desktop.mjs)가 하고, 여기는 그 말(한 줄에 JSON 하나)을 듣는다.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod notify;
mod update;

use std::io::{BufRead, BufReader};
use std::collections::{hash_map::RandomState, HashMap};
use std::hash::{BuildHasher, Hasher};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::Value;
use tauri::menu::{Menu, MenuItem, MenuItemKind};
use tauri::tray::TrayIconBuilder;
use tauri::webview::NewWindowResponse;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
struct App {
    host: Mutex<Option<Child>>,  // 표준 입력을 쥐고 있다. 앱이 죽으면 닫혀서 host도 끝난다
    server: Mutex<Option<Url>>,  // 지금 보여 주는 lycao 주소
    keys: Mutex<Vec<MenuItem<tauri::Wry>>>, // 메뉴에 넣은 ⌘W와 ⌘R. 글자를 고른 언어로 바꾸려고 쥐고 있다. 이름표(id)가 labels의 이름과 같다
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

// 기본 메뉴에서 ⌘W(창 닫기)를 탭 닫기로 바꾸고, 보기 메뉴에 새로고침(⌘R)을 넣는다. 메뉴로 받아야 파일 미리 보기처럼 화면 속 다른 문서에 초점이 있어도 된다
fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    let item = MenuItem::with_id(app, "close", "Close Tab", true, Some("CmdOrCtrl+W"))?;
    let reload = MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?;
    let mut put = false;
    for m in menu.items()? {
        let MenuItemKind::Submenu(sub) = m else { continue };
        if sub.text()? == "View" { sub.prepend(&reload)?; }
        for i in sub.items()? {
            let MenuItemKind::Predefined(p) = &i else { continue };
            if p.text()?.replace('&', "") != "Close Window" { continue; }
            sub.remove(p)?;
            if !put { sub.prepend(&item)?; put = true; }
        }
    }
    *app.state::<App>().keys.lock().unwrap() = vec![item, reload];
    Ok(menu)
}

// 닫을 탭이나 창이 화면에 없으면(ui/app/tabs.js의 closeKey) 앱 창을 닫는다
fn close(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") { let _ = w.eval("window.closeKey?.() || (location.href = `lycao:hide?key=${window.LYCAO_APP}`)"); }
}

// 화면이 멈춰서 스스로 못 해도 되게 앱이 새로고침한다. 보던 곳은 그 전에 화면이 적어 둔다 (ui/app/search.js의 keepPlace)
// 기다림 화면은 새로고침하지 않는다. lycao로 옮기는 순간과 겹치면 옮기지 못한다
fn reload(app: &AppHandle) {
    if app.state::<App>().server.lock().unwrap().is_none() { return; }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval("window.keepPlace?.()");
        std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(100)); let _ = w.reload(); });
    }
}

// 창 안에서 열 주소인지: 앱에 든 기다림 화면과 lycao 서버만. 나머지는 기본 브라우저로 보낸다
// 기다림 화면은 서버가 켜지기 전까지만 연다. 그 뒤에 뒤로 가기(백스페이스, 마우스의 뒤로 버튼)로 돌아가면 lycao로 다시 옮겨 줄 것이 없어 화면이 빈 채로 멈춘다
fn inside(app: &AppHandle, url: &Url) -> bool {
    if url.scheme() == "about" || url.scheme() == "blob" { return true; }
    let state = app.state::<App>();
    let server = state.server.lock().unwrap();
    if url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") { return server.is_none(); }
    server.as_ref().is_some_and(|s| s.origin() == url.origin())
}

// AI의 답에 든 링크도 여기로 온다. 웹 주소와 메일만 열고, file: 이나 다른 앱을 부르는 주소는 버린다
fn outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

// 기다림 화면에 이유를 보여 준다. 이미 lycao 화면이 떠 있으면 그대로 둔다 (다시 켜는 중)
fn fail(app: &AppHandle, text: &str) {
    if app.state::<App>().server.lock().unwrap().is_some() { return; }
    if let Some(w) = app.get_webview_window("main") { let _ = w.eval(format!("window.fail?.({})", Value::from(text))); }
}

fn hear(app: &AppHandle, line: &str, show_item: &MenuItem<tauri::Wry>, quit_item: &MenuItem<tauri::Wry>) {
    let Ok(m) = serde_json::from_str::<Value>(line) else { return };
    if let Some(s) = m["labels"]["show"].as_str() { let _ = show_item.set_text(s); }
    if let Some(s) = m["labels"]["quit"].as_str() { let _ = quit_item.set_text(s); }
    for i in app.state::<App>().keys.lock().unwrap().iter() { if let Some(s) = m["labels"][i.id().as_ref()].as_str() { let _ = i.set_text(s); } }
    match m["state"].as_str() {
        Some("ready") => {
            let Some(url) = m["url"].as_str().and_then(|u| Url::parse(u).ok()) else { return };
            let Some(w) = app.get_webview_window("main") else { return };
            let state = app.state::<App>();
            // 같은 주소면 화면이 알아서 다시 잇는다. 옮기면 쓰던 글이 사라지므로 주소가 바뀔 때만 옮긴다
            if state.server.lock().unwrap().replace(url.clone()) == Some(url.clone()) { return; }
            // 방문 기록에 기다림 화면을 남기지 않는다. 남으면 백스페이스가 뒤로 가기를 시작하고, 막아도 화면이 서버와 이어 둔 연결이 말없이 끊긴다
            let _ = w.eval(format!("location.replace({})", Value::from(url.as_str())));
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(3));
                if w.url().is_ok_and(|u| u.origin() != url.origin()) { let _ = w.navigate(url); } // 그래도 안 옮겨졌으면 앱이 옮긴다
            });
        }
        Some("failed") => fail(app, m["text"].as_str().unwrap_or_default()),
        _ => {}
    }
}

fn run_host(app: AppHandle, show_item: MenuItem<tauri::Wry>, quit_item: MenuItem<tauri::Wry>) {
    std::thread::spawn(move || loop {
        let node = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("lycao-node"))).unwrap_or_else(|| PathBuf::from("lycao-node"));
        let script = app.path().resource_dir().unwrap_or_default().join("app/desktop/host.mjs");
        match Command::new(node).arg(script).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
            Ok(mut child) => {
                let (out, err) = (child.stdout.take(), child.stderr.take());
                // 오류 글은 끝까지 읽어 둔다 (안 읽으면 host가 쓰다가 멈춘다). 보여 줄 것은 끝의 1,000자면 된다
                let why = std::thread::spawn(move || {
                    let mut last = String::new();
                    for line in err.into_iter().flat_map(|e| BufReader::new(e).lines().map_while(Result::ok)) {
                        last.push_str(&line);
                        last.push('\n');
                        if last.len() > 8000 { last = last.chars().skip(last.chars().count() - 1000).collect(); }
                    }
                    last
                });
                *app.state::<App>().host.lock().unwrap() = Some(child);
                if let Some(out) = out {
                    for line in BufReader::new(out).lines().map_while(Result::ok) { hear(&app, &line, &show_item, &quit_item); }
                }
                // 말이 끊겼다 = host가 끝났다. 앱을 끄는 중이면 quit()이 먼저 꺼내 갔다
                let Some(mut dead) = app.state::<App>().host.lock().unwrap().take() else { return };
                let _ = dead.wait();
                fail(&app, why.join().unwrap_or_default().trim());
            }
            Err(e) => fail(&app, &e.to_string()),
        }
        std::thread::sleep(Duration::from_secs(2));
    });
}

// host의 입력을 닫아 서버까지 끄게 하고, 끝날 때까지 잠깐(2초) 기다린다
fn quit(app: &AppHandle) {
    let Some(mut child) = app.state::<App>().host.lock().unwrap().take() else { return };
    drop(child.stdin.take());
    for _ in 0..40 {
        if matches!(child.try_wait(), Ok(Some(_))) { return; }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(App::default())
        .menu(menu)
        .on_menu_event(|app, e| match e.id.as_ref() { "close" => close(app), "reload" => reload(app), _ => {} })
        .setup(|app| {
            let (nav, new) = (app.handle().clone(), app.handle().clone());
            // 화면이 앱 안에 있는 것을 알고, 알림을 부탁할 때 보여 주는 표. 켤 때마다 새로 만든다
            let key = format!("{:016x}", RandomState::new().build_hasher().finish());
            // LYCAO_UPDATE: 스스로 업데이트할 수 있는 앱의 버전. 이것이 없는 예전 앱에는 화면이 부탁하지 않는다
            let mark = format!("window.LYCAO_APP = '{key}'; window.LYCAO_UPDATE = '{}'", app.package_info().version);
            #[cfg(target_os = "macos")]
            notify::init(app.handle());
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("lycao")
                .inner_size(1360.0, 880.0)
                .min_inner_size(390.0, 480.0)
                .initialization_script(mark)
                .background_throttling(BackgroundThrottlingPolicy::Disabled) // 창을 닫아 둔 동안에도 새 답을 확인해야 알릴 수 있다
                .on_navigation(move |url| {
                    if url.scheme() == "lycao" {
                        let q: HashMap<String, String> = url.query_pairs().into_owned().collect();
                        if q.get("key") == Some(&key) {
                            #[cfg(target_os = "macos")]
                            notify::hear(url.path(), &q);
                            update::hear(&nav, url.path());
                            if url.path() == "reload" { reload(&nav); }
                            if url.path() == "hide" { if let Some(w) = nav.get_webview_window("main") { let _ = w.hide(); } }
                        }
                        return false;
                    }
                    let ok = inside(&nav, url); if !ok { outside(&nav, url); }
                    ok
                })
                .on_new_window(move |url, _| { outside(&new, &url); NewWindowResponse::Deny })
                .on_page_load(|_, p| if std::env::var_os("LYCAO_DEBUG").is_some() { eprintln!("page {:?} {}", p.event(), p.url()) })
                .disable_drag_drop_handler() // 켜 두면 화면의 파일 끌어 놓기와 채팅 순서 바꾸기가 막힌다
                .build()?;

            let show_item = MenuItem::with_id(app, "show", "lycao", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            TrayIconBuilder::with_id("lycao")
                .icon_templated(tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?)
                .tooltip("lycao")
                .menu(&Menu::with_items(app, &[&show_item, &quit_item])?)
                .on_menu_event(|app, e| match e.id.as_ref() { "show" => show(app), "quit" => app.exit(0), _ => {} })
                .build(app)?;
            run_host(app.handle().clone(), show_item, quit_item);
            Ok(())
        })
        // 창을 닫아도 메뉴바에 남는다. 끄는 것은 메뉴의 끝내기나 ⌘Q
        .on_window_event(|w, e| if let WindowEvent::CloseRequested { api, .. } = e { api.prevent_close(); let _ = w.hide(); })
        .build(tauri::generate_context!())
        .expect("lycao failed to start")
        .run(|app, e| match e {
            RunEvent::Exit => quit(app),
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => show(app),
            _ => {}
        });
}
