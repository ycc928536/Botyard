#[cfg(target_os = "macos")]
mod native {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest,
        UNUserNotificationCenter,
    };
    use std::{sync::mpsc, time::Duration};

    pub fn run(completed: Option<bool>) -> Result<bool, String> {
        // Creating a notification center outside a signed .app can raise an exception.
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        if !exe
            .parent()
            .and_then(|p| p.parent())
            .is_some_and(|p| p.join("Info.plist").is_file())
        {
            return Err("请从 AgentMatrix.app 启动后启用通知".into());
        }
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let (tx, rx) = mpsc::channel();
        if let Some(success) = completed {
            let content = UNMutableNotificationContent::new();
            content.setTitle(&NSString::from_str(if success {
                "任务已完成"
            } else {
                "任务失败"
            }));
            content.setBody(&NSString::from_str("打开 AgentMatrix 任务中心查看详情"));
            let id = NSString::from_str(&format!("task-{:?}", std::time::SystemTime::now()));
            let request =
                UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
            let callback = RcBlock::new(move |error: *mut NSError| {
                let _ = tx.send(if error.is_null() {
                    Ok(true)
                } else {
                    Err("macOS 未能发送通知".to_string())
                });
            });
            center.addNotificationRequest_withCompletionHandler(&request, Some(&callback));
        } else {
            let callback = RcBlock::new(move |granted: Bool, error: *mut NSError| {
                let _ = tx.send(if error.is_null() {
                    Ok(granted.as_bool())
                } else {
                    Err("macOS 通知授权请求失败".to_string())
                });
            });
            center.requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert,
                &callback,
            );
        }
        rx.recv_timeout(Duration::from_secs(90))
            .map_err(|_| "等待系统通知授权或发送结果超时".to_string())?
    }
}

#[tauri::command]
pub async fn task_notification(completed: Option<bool>) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || native::run(completed))
        .await
        .map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = completed;
        Err("当前平台不支持 macOS 通知".into())
    }
}
