//! The one connection to Tasker, opened by Tasker. It knows who may do what and turns notes into
//! Markdown; this server only asks.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::Duration;

use serde_json::Value;
use tokio::sync::{mpsc, oneshot};

const PATIENCE: Duration = Duration::from_secs(20);

#[derive(Default)]
pub struct Link {
    out: Mutex<Option<(u64, mpsc::UnboundedSender<String>)>>,
    waiting: Mutex<HashMap<u64, oneshot::Sender<Value>>>,
    next: AtomicU64,
}

impl Link {
    /// A new connection replaces the one before.
    pub fn up(&self, out: mpsc::UnboundedSender<String>) -> u64 {
        let id = self.next.fetch_add(1, Relaxed);
        *self.out.lock().unwrap() = Some((id, out));
        self.waiting.lock().unwrap().clear();
        id
    }

    pub fn down(&self, id: u64) {
        let mut out = self.out.lock().unwrap();
        if out.as_ref().is_some_and(|(o, _)| *o == id) {
            *out = None;
            self.waiting.lock().unwrap().clear();
        }
    }

    pub fn answered(&self, mut answer: Value) {
        let asked = answer["q"].as_u64().and_then(|q| self.waiting.lock().unwrap().remove(&q));
        if let Some(tx) = asked {
            let _ = tx.send(answer["a"].take());
        }
    }

    /// `None`: Tasker is not there or did not answer in time.
    pub async fn ask(&self, mut question: Value) -> Option<Value> {
        let q = self.next.fetch_add(1, Relaxed);
        question["q"] = q.into();
        let (tx, rx) = oneshot::channel();
        {
            let out = self.out.lock().unwrap();
            let (_, out) = out.as_ref()?;
            self.waiting.lock().unwrap().insert(q, tx);
            out.send(question.to_string()).ok()?;
        }
        let answer = tokio::time::timeout(PATIENCE, rx).await;
        self.waiting.lock().unwrap().remove(&q);
        answer.ok()?.ok()
    }
}
