//! Tasker's live server: notes that many people write in at once, and the messages about changes.
//! It knows documents and connections. Who somebody is and what they may do, it hears from Tasker,
//! which also passes the browsers' connections on. See `src/server/live.ts` for the other side.

mod doc;
mod link;
mod store;
mod wire;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::State;
use axum::extract::ws::{Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::serve::ListenerExt;
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD as B64};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::{Notify, mpsc};
use yrs::StateVector;
use yrs::updates::decoder::Decode;

use doc::Msg;

/// Messages that may wait for one browser. One that is slower than that is disconnected and catches up later.
const QUEUE: usize = 1024;
/// A sealed document is handed in as a whole, and it may be as large as `doc::MAX_STATE`.
const MAX_MESSAGE: usize = 9 * 1024 * 1024;
const MAX_CONTROL: usize = 64 * 1024 * 1024;
/// Open texts per connection: the design book opens every section at once, and each project is a room too.
/// shortcut: a longer book leaves the rest unopened; open only the visible sections when that happens.
const MAX_DOCS: usize = 512;
/// On a canvas the stroke that is being drawn comes along, `src/client/canvas/others.ts`.
const MAX_CURSOR: usize = 4000;
const PING: Duration = Duration::from_secs(25);
const SILENCE: Duration = Duration::from_secs(70);

pub struct App {
    secret: String,
    pub store: store::Store,
    pub link: link::Link,
    conns: Mutex<HashMap<u64, Arc<Conn>>>,
    rooms: Mutex<HashMap<String, mpsc::UnboundedSender<Msg>>>,
    /// Texts in which writing pauses, and until when at the latest.
    held: Mutex<HashMap<String, Instant>>,
}

/// One browser tab.
pub struct Conn {
    pub id: u64,
    /// `None`: not signed in.
    pub user: Option<String>,
    pub name: Mutex<String>,
    pub avatar: String,
    out: mpsc::Sender<Message>,
    end: Notify,
    docs: Mutex<HashSet<String>>,
}

impl Conn {
    pub fn send(&self, m: Message) {
        if self.out.try_send(m).is_err() {
            self.close();
        }
    }

    pub fn close(&self) {
        self.end.notify_one();
    }
}

impl App {
    /// Hands a message to a note's room, which is opened if need be.
    fn to_room(self: &Arc<Self>, id: &str, msg: Msg, open: bool) {
        let mut rooms = self.rooms.lock().unwrap();
        if let Some(tx) = rooms.get(id) {
            let _ = tx.send(msg);
        } else if open {
            let (tx, rx) = mpsc::unbounded_channel();
            let _ = tx.send(msg);
            rooms.insert(id.to_owned(), tx.clone());
            let (app, id) = (self.clone(), id.to_owned());
            tokio::spawn(async move {
                let _ = tokio::spawn(doc::run(app.clone(), id.clone(), tx, rx)).await;
                app.room_ended(&id);
            });
        }
    }

    /// Takes a room off the list, unless somebody has just asked for it.
    pub fn close_room(&self, id: &str, rx: &mpsc::UnboundedReceiver<Msg>) -> bool {
        let mut rooms = self.rooms.lock().unwrap();
        let unused = rx.is_empty();
        if unused {
            rooms.remove(id);
        }
        unused
    }

    /// After a proper end nobody is in it. Otherwise it broke: everybody comes back and starts from what is kept.
    fn room_ended(&self, id: &str) {
        let conns = self.conns.lock().unwrap();
        let mut rooms = self.rooms.lock().unwrap();
        if rooms.get(id).is_some_and(|tx| tx.is_closed()) {
            rooms.remove(id);
            for c in conns.values().filter(|c| c.docs.lock().unwrap().contains(id)) {
                c.close();
            }
        }
    }

    pub fn signed_in(&self) -> Vec<Arc<Conn>> {
        self.conns.lock().unwrap().values().filter(|c| c.user.is_some()).cloned().collect()
    }

    pub fn held_until(&self, id: &str) -> Option<Instant> {
        self.held.lock().unwrap().get(id).copied().filter(|at| *at > Instant::now())
    }

    /// Writing pauses in these texts. Tasker hears of each when it has all that was written in it.
    fn hold(self: &Arc<Self>, docs: Vec<String>, time: Duration) {
        let until = Instant::now() + time;
        {
            let mut held = self.held.lock().unwrap();
            held.retain(|_, at| *at > Instant::now());
            held.extend(docs.iter().map(|d| (d.clone(), until)));
        }
        let unsaved: HashSet<String> = match self.store.unsaved() {
            Ok(docs) => docs.into_iter().collect(),
            // Not reported as handed in, so nothing is done with them.
            Err(e) => return eprintln!("live.db: {e}"),
        };
        let mut still = vec![];
        for doc in docs {
            if self.rooms.lock().unwrap().contains_key(&doc) || unsaved.contains(&doc) {
                self.to_room(&doc, Msg::Hold(until), true);
            } else {
                still.push(doc);
            }
        }
        self.tell_held(&still);
    }

    pub fn tell_held(self: &Arc<Self>, docs: &[String]) {
        let (app, question) = (self.clone(), json!({ "t": "held", "doc": "", "docs": docs }));
        tokio::spawn(async move { app.link.ask(question).await });
    }

    /// Writing goes on. `forget`: the texts are sealed with another key now, or no longer, so the documents start over.
    fn release(&self, docs: &[String], forget: bool) {
        let free: HashSet<&String> = docs.iter().collect();
        self.held.lock().unwrap().retain(|d, _| !free.contains(d));
        // Until the end, so that no room opens with a document that is about to go.
        let rooms = self.rooms.lock().unwrap();
        let mut closed = Vec::new();
        for doc in docs {
            match rooms.get(doc) {
                Some(tx) => drop(tx.send(Msg::Release { forget })),
                None => closed.push(doc.as_str()),
            }
        }
        if forget && let Err(e) = self.store.forget(&closed) {
            eprintln!("live.db: {e}");
        }
    }

    fn to_all_rooms(&self, msg: impl Fn() -> Msg) {
        for tx in self.rooms.lock().unwrap().values() {
            let _ = tx.send(msg());
        }
    }
}

#[tokio::main]
async fn main() {
    let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
    let secret = var("LIVE_SECRET").unwrap_or_default();
    if secret.len() < 16 {
        eprintln!("LIVE_SECRET is missing or shorter than 16 characters. Both servers need the same one, for example from: openssl rand -hex 32");
        std::process::exit(1);
    }
    let path = PathBuf::from(var("LIVE_DATABASE_PATH").unwrap_or_else(|| "./data/live.db".into()));
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).expect("the folder for the database");
    }
    let app = Arc::new(App {
        secret,
        store: store::Store::open(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())),
        link: link::Link::default(),
        conns: Mutex::default(),
        rooms: Mutex::default(),
        held: Mutex::default(),
    });

    let address = format!("{}:{}", var("LIVE_HOST").unwrap_or_else(|| "127.0.0.1".into()), var("LIVE_PORT").unwrap_or_else(|| "3001".into()));
    let listener = tokio::net::TcpListener::bind(&address).await.unwrap_or_else(|e| panic!("{address}: {e}"));
    println!("Tasker live is running on {address} (database: {})", path.display());
    let routes = axum::Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/live", get(browser))
        .route("/control", get(control))
        .with_state(app);
    let listener = listener.tap_io(|tcp| {
        let _ = tcp.set_nodelay(true);
    });
    // Everything confirmed is on disk, so stopping needs no farewell.
    tokio::select! {
        r = axum::serve(listener, routes) => r.expect("serving"),
        () = stopped() => {}
    }
}

async fn stopped() {
    use tokio::signal::unix::{SignalKind, signal};
    let mut term = signal(SignalKind::terminate()).expect("signals");
    tokio::select! {
        _ = term.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}

/// Only Tasker knows the secret; browsers reach this server through it.
fn trusted(app: &App, headers: &HeaderMap) -> bool {
    let given = headers.get("x-live-secret").map(|v| v.as_bytes()).unwrap_or_default();
    given.len() == app.secret.len() && given.iter().zip(app.secret.as_bytes()).fold(0, |d, (a, b)| d | (a ^ b)) == 0
}

/* -------------------------------------------------------------------- Browser */

#[derive(Deserialize)]
struct Who {
    id: String,
    name: String,
    avatar: String,
}

async fn browser(State(app): State<Arc<App>>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let id = header("x-live-conn").and_then(|v| v.parse().ok());
    let who = header("x-live-who").and_then(|v| serde_json::from_slice::<Option<Who>>(&B64.decode(v).ok()?).ok());
    let (true, Some(id), Some(who)) = (trusted(&app, &headers), id, who) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    ws.max_message_size(MAX_MESSAGE).max_frame_size(MAX_MESSAGE).on_upgrade(move |socket| serve_browser(app, socket, id, who))
}

/// What one browser may send: about 60 messages a second, large ones count more.
struct Budget {
    left: f64,
    at: Instant,
}

impl Budget {
    const PER_SECOND: f64 = 60.0;
    const MOST: f64 = 600.0;

    fn take(&mut self, bytes: usize) -> bool {
        let now = Instant::now();
        self.left = (self.left + (now - self.at).as_secs_f64() * Self::PER_SECOND).min(Self::MOST);
        self.at = now;
        self.left -= 1.0 + bytes as f64 / 16_384.0;
        self.left >= 0.0
    }
}

async fn serve_browser(app: Arc<App>, mut socket: WebSocket, id: u64, who: Option<Who>) {
    let (out, mut waiting) = mpsc::channel(QUEUE);
    let (user, name, avatar) = who.map_or((None, String::new(), String::new()), |w| (Some(w.id), w.name, w.avatar));
    let conn = Arc::new(Conn { id, user, name: Mutex::new(name), avatar, out, end: Notify::new(), docs: Mutex::default() });
    app.conns.lock().unwrap().insert(id, conn.clone());
    conn.send(Message::Text(json!({ "ready": id }).to_string().into()));

    let mut budget = Budget { left: Budget::MOST, at: Instant::now() };
    let mut heard = Instant::now();
    let mut ping = tokio::time::interval(PING);
    loop {
        tokio::select! {
            () = conn.end.notified() => break,
            Some(m) = waiting.recv() => {
                // A browser that takes nothing any more must not hold this up for good.
                let sent = tokio::select! {
                    r = socket.send(m) => r.is_ok(),
                    () = conn.end.notified() => false,
                    () = tokio::time::sleep(SILENCE) => false,
                };
                if !sent { break }
            }
            m = socket.recv() => {
                let Some(Ok(m)) = m else { break };
                heard = Instant::now();
                let fine = match m {
                    Message::Binary(data) => budget.take(data.len()) && on_binary(&app, &conn, data),
                    Message::Text(text) => budget.take(text.len()) && on_text(&app, &conn, &text),
                    Message::Close(_) => false,
                    _ => true,
                };
                if !fine { break }
            }
            _ = ping.tick() => {
                if heard.elapsed() > SILENCE { break }
                conn.send(Message::Ping(Default::default()));
            }
        }
    }
    app.conns.lock().unwrap().remove(&id);
    let docs = std::mem::take(&mut *conn.docs.lock().unwrap());
    for doc in docs {
        app.to_room(&doc, Msg::Leave { conn: id }, false);
    }
}

/// `false` ends the connection: nothing a proper client sends.
fn on_binary(app: &Arc<App>, conn: &Arc<Conn>, data: axum::body::Bytes) -> bool {
    let Some((kind, id, content)) = wire::parse(&data) else { return false };
    match kind {
        wire::OPEN | wire::SEALED_OPEN => {
            let Some((epoch, sv)) = content.split_first_chunk() else { return false };
            let sealed = kind == wire::SEALED_OPEN;
            let Ok(sv) = (if sealed { Ok(StateVector::default()) } else { StateVector::decode_v1(sv) }) else { return false };
            {
                let mut docs = conn.docs.lock().unwrap();
                // Not the end of the connection: the browser would come back, ask for the same again, and so forever.
                if docs.len() >= MAX_DOCS && !docs.contains(id) {
                    return true;
                }
                docs.insert(id.to_owned());
            }
            app.to_room(id, Msg::Open { conn: conn.clone(), epoch: u64::from_be_bytes(*epoch), sv, sealed }, true);
        }
        wire::EDIT | wire::SEALED_EDIT => {
            let Some((seq, update)) = content.split_first_chunk() else { return false };
            let msg = Msg::Edit { conn: conn.id, seq: u32::from_be_bytes(*seq), data: data.slice_ref(update), sealed: kind == wire::SEALED_EDIT };
            app.to_room(id, msg, false);
        }
        wire::DONE => app.to_room(id, Msg::Done { conn: conn.id, data: data.slice_ref(content) }, false),
        wire::CLOSE => {
            conn.docs.lock().unwrap().remove(id);
            app.to_room(id, Msg::Leave { conn: conn.id }, false);
        }
        _ => return false,
    }
    true
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Said {
    Cursor { doc: String, at: Option<String> },
    Name(String),
}

fn on_text(app: &Arc<App>, conn: &Arc<Conn>, text: &str) -> bool {
    match serde_json::from_str(text) {
        Ok(Said::Cursor { doc, at }) if at.as_ref().is_none_or(|a| a.len() <= MAX_CURSOR) => {
            app.to_room(&doc, Msg::Cursor { conn: conn.id, at }, false);
        }
        // Whoever is signed in has a name already.
        Ok(Said::Name(name)) if conn.user.is_none() => {
            *conn.name.lock().unwrap() = name.trim().chars().filter(|c| !c.is_control()).take(40).collect();
            // Not under the lock: a broken room takes both the other way round.
            let docs = conn.docs.lock().unwrap().clone();
            for doc in &docs {
                app.to_room(doc, Msg::Renamed { conn: conn.id }, false);
            }
        }
        _ => return false,
    }
    true
}

/* --------------------------------------------------------------------- Tasker */

async fn control(State(app): State<Arc<App>>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    if !trusted(&app, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    ws.max_message_size(MAX_CONTROL).max_frame_size(MAX_CONTROL).on_upgrade(move |socket| serve_tasker(app, socket))
}

async fn serve_tasker(app: Arc<App>, mut socket: WebSocket) {
    let (out, mut waiting) = mpsc::unbounded_channel::<String>();
    let id = app.link.up(out);
    // Edits from before a crash that never became Markdown.
    match app.store.unsaved() {
        Ok(docs) => docs.iter().for_each(|doc| app.to_room(doc, Msg::Changed, true)),
        Err(e) => eprintln!("live.db: {e}"),
    }
    app.to_all_rooms(|| Msg::Linked);
    // Changes may have been missed in between; browsers load anew when they hear this a second time.
    for (id, c) in app.conns.lock().unwrap().iter() {
        c.send(Message::Text(json!({ "ready": id }).to_string().into()));
    }
    let mut heard = Instant::now();
    let mut ping = tokio::time::interval(PING);
    loop {
        tokio::select! {
            m = waiting.recv() => match m {
                Some(m) => if socket.send(Message::Text(m.into())).await.is_err() { break },
                // A newer connection has taken over.
                None => break,
            },
            m = socket.recv() => {
                let Some(Ok(m)) = m else { break };
                heard = Instant::now();
                if let Message::Text(text) = m {
                    match serde_json::from_str(&text) {
                        Ok(v) => on_tasker(&app, v),
                        Err(_) => break,
                    }
                }
            }
            _ = ping.tick() => {
                if heard.elapsed() > SILENCE || socket.send(Message::Ping(Default::default())).await.is_err() { break }
            }
        }
    }
    app.link.down(id);
}

fn docs_in(v: &Value) -> Vec<String> {
    v["docs"].as_array().into_iter().flatten().filter_map(|d| d.as_str().map(str::to_owned)).collect()
}

fn on_tasker(app: &Arc<App>, mut v: Value) {
    match v["t"].as_str() {
        Some("answer") => app.link.answered(v),
        Some("changed") => {
            if let Some(doc) = v["doc"].as_str() {
                app.to_room(doc, Msg::Changed, false);
            }
        }
        Some("hold") => app.hold(docs_in(&v), Duration::from_millis(v["ms"].as_u64().unwrap_or(0))),
        Some("release") => app.release(&docs_in(&v), v["forget"] == true),
        Some("access") => app.to_all_rooms(|| Msg::Access),
        // A message about a change, for these connections.
        Some("event") => {
            let Value::String(data) = v["data"].take() else { return };
            let text = Utf8Bytes::from(data);
            let conns = app.conns.lock().unwrap();
            for id in v["to"].as_array().into_iter().flatten().filter_map(Value::as_u64) {
                if let Some(c) = conns.get(&id) {
                    c.send(Message::Text(text.clone()));
                }
            }
        }
        _ => {}
    }
}
