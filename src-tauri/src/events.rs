use serde::Serialize;
use serde_json::Value;
use tokio::sync::broadcast;

#[derive(Clone, Debug, Serialize)]
pub struct NativeEvent {
    pub name: String,
    pub payload: Value,
}

#[derive(Clone)]
pub struct EventHub {
    sender: broadcast::Sender<NativeEvent>,
}

impl Default for EventHub {
    fn default() -> Self {
        Self {
            sender: broadcast::channel(128).0,
        }
    }
}

impl EventHub {
    pub fn emit(&self, name: &str, payload: impl Serialize) {
        match serde_json::to_value(payload) {
            Ok(payload) => {
                let _ = self.sender.send(NativeEvent {
                    name: name.to_owned(),
                    payload,
                });
            }
            Err(_) => tracing::error!("Could not serialize native event"),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<NativeEvent> {
        self.sender.subscribe()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn event_subscribers_receive_payloads_and_can_drop() {
        let hub = EventHub::default();
        let mut receiver = hub.subscribe();
        hub.emit("storage-changed", serde_json::json!({"ready":true}));
        let event = receiver.recv().await.unwrap();
        assert_eq!(event.name, "storage-changed");
        assert_eq!(event.payload["ready"], true);
        drop(receiver);
        hub.emit("unused", ());
    }
}
