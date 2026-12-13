pub mod config;
pub mod files;
pub mod installations;
pub mod integrations;
pub mod macros;
pub mod roblox;
pub mod system;

use crate::error::{AppError, Result};
use crate::state::AppState;
use std::sync::Arc;

pub async fn blocking<Value: Send + 'static>(
    state: Arc<AppState>,
    operation: impl FnOnce(Arc<AppState>) -> Result<Value> + Send + 'static,
) -> Result<Value> {
    tokio::task::spawn_blocking(move || operation(state))
        .await
        .map_err(|_| AppError::Internal("A native operation could not complete".into()))?
}
