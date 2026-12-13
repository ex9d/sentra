//! WebView2's normal navigation callback does not include iframe navigation.
//! Cancel secret-free signup signals before a frame can send any request.
use crate::error::{AppError, Result};
use std::sync::{Arc, atomic::AtomicU8};
use webview2_com::{
    Microsoft::Web::WebView2::Win32::ICoreWebView2Controller, NavigationStartingEventHandler,
    take_pwstr,
};

pub fn install(controller: ICoreWebView2Controller, state: Arc<AtomicU8>) -> Result<()> {
    let result = unsafe {
        controller.CoreWebView2().and_then(|webview| {
            let mut token = 0;
            webview.add_FrameNavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                    if let Some(args) = args {
                        let mut uri = Default::default();
                        args.Uri(&mut uri)?;
                        if let Ok(url) = url::Url::parse(&take_pwstr(uri))
                            && super::signup::password_signal(&url, &state)
                        {
                            args.SetCancel(true)?;
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )
        })
    };
    result.map_err(|error| {
        AppError::PermissionDenied(format!(
            "The signup browser could not initialize safe submission tracking: {error}"
        ))
    })
}
