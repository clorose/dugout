// 맥 알림. 화면(ui/app/notify.js)이 duggle: 주소로 부탁하면 띄우고, 누르면 창을 앞으로 가져와 그 대화를 연다.
// 화면에 앱 기능을 부르는 권한을 주지 않으려고 주소로 받는다. 화면에 넣어 준 표(key)가 같을 때만 듣는다
use std::collections::HashMap;
use std::sync::OnceLock;

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread};
use objc2_foundation::{NSArray, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotification, UNNotificationPresentationOptions, UNNotificationRequest,
    UNNotificationResponse, UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use serde_json::Value;
use tauri::{AppHandle, Manager, Url};

static APP: OnceLock<AppHandle> = OnceLock::new();

fn page(call: &str, arg: Value) {
    if let Some(w) = APP.get().and_then(|a| a.get_webview_window("main")) { let _ = w.eval(format!("{call}?.({arg})")); }
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "DuggleNotes"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        // 창이 뒤에 있어도 앱은 앞일 수 있다. 화면이 알릴지 정했으니 늘 보여 준다
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(&self, _: &UNUserNotificationCenter, _: &UNNotification, done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>) {
            done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List | UNNotificationPresentationOptions::Sound,));
        }
        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(&self, _: &UNUserNotificationCenter, r: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
            let id = r.notification().request().identifier().to_string();
            if let Some(app) = APP.get() { crate::show(app); }
            page("window.openTalk", Value::from(id));
            done.call(());
        }
    }
);

// 묶은 앱(.app)이 아니면 알림 센터를 부르는 순간 죽는다 (cargo run)
fn center() -> Option<Retained<UNUserNotificationCenter>> {
    let bundled = std::env::current_exe().is_ok_and(|p| p.to_string_lossy().contains(".app/Contents/MacOS/"));
    bundled.then(UNUserNotificationCenter::currentNotificationCenter)
}

pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let Some(c) = center() else { return };
    let d: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(), init] };
    c.setDelegate(Some(ProtocolObject::from_ref(&*d)));
    std::mem::forget(d); // 센터는 약하게만 쥔다. 앱이 끝날 때까지 둔다
}

pub fn hear(url: &Url, key: &str) {
    let q: HashMap<_, _> = url.query_pairs().into_owned().collect();
    if q.get("key").map(String::as_str) != Some(key) { return; }
    let Some(c) = center() else { return };
    let get = |k: &str| NSString::from_str(q.get(k).map(String::as_str).unwrap_or_default());
    match url.path() {
        "allow" => {
            let done = RcBlock::new(|ok: Bool, _: *mut NSError| page("window.noteAnswer", Value::from(ok.as_bool())));
            c.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &done);
        }
        "notify" => {
            let n = UNMutableNotificationContent::new();
            n.setTitle(&get("title"));
            n.setBody(&get("body"));
            n.setSound(Some(&UNNotificationSound::defaultSound()));
            let done = RcBlock::new(|e: *mut NSError| if std::env::var_os("DUGGLE_DEBUG").is_some() {
                eprintln!("notify {}", unsafe { e.as_ref() }.map_or("ok".into(), |e| e.localizedDescription().to_string()));
            });
            c.addNotificationRequest_withCompletionHandler(&UNNotificationRequest::requestWithIdentifier_content_trigger(&get("id"), &n, None), Some(&done));
        }
        "clear" => c.removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(&[get("id")])),
        _ => {}
    }
}
