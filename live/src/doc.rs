//! One task per open note. It alone touches the document, so everything happens in order.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::ws::Message;
use base64::{Engine, prelude::BASE64_STANDARD as B64};
use serde_json::{Value, json};
use tokio::sync::mpsc;
use tokio::time::{Instant, sleep_until};
use yrs::updates::{decoder::Decode, encoder::Encode};
use yrs::{Doc, ReadTxn, StateVector, Transact, Update, merge_updates_v1};

use crate::store::Saved;
use crate::{App, Conn, wire};

mod sealed;
use sealed::Sealed;

/// Edits are collected this long and then go out as one message, cursors as well.
const EDITS: Duration = Duration::from_millis(50);
const CURSORS: Duration = Duration::from_millis(100);
/// The note becomes Markdown this long after the last edit, and at the latest this long after the first.
const QUIET: Duration = Duration::from_secs(2);
const LATEST: Duration = Duration::from_secs(10);
/// When writing pauses, what is on its way may still arrive for this long.
const GRACE: Duration = Duration::from_secs(1);
/// When Tasker could not be asked.
const AGAIN: Duration = Duration::from_secs(1);
/// A document that has grown beyond this cannot be written in any more.
const MAX_STATE: usize = 8 * 1024 * 1024;

pub enum Msg {
    /// `sealed`: by a client that knows the project is encrypted, and has the key.
    Open { conn: Arc<Conn>, epoch: u64, sv: StateVector, sealed: bool },
    Edit { conn: u64, seq: u32, data: Bytes, sealed: bool },
    /// The result of a job in a sealed room.
    Done { conn: u64, data: Bytes },
    Stored { job: u32, answer: Option<Value> },
    Cursor { conn: u64, at: Option<String> },
    Renamed { conn: u64 },
    Leave { conn: u64 },
    /// The text was changed outside of this server.
    Changed,
    /// Writing pauses, until then at the latest, and everything is handed in.
    Hold(std::time::Instant),
    Release { forget: bool },
    /// Somebody's rights may have changed.
    Access,
    /// Tasker is there (again).
    Linked,
    Roles(Option<HashMap<Option<String>, u8>>),
    Synced { answer: Option<Value>, upto: i64, epoch: u64 },
}

const VIEW: u8 = 1;
const EDIT: u8 = 2;

struct Member {
    conn: Arc<Conn>,
    role: u8,
    at: Option<String>,
}

struct Joining {
    conn: Arc<Conn>,
    epoch: u64,
    sv: StateVector,
    sealed: bool,
}

struct Room {
    app: Arc<App>,
    id: String,
    tx: mpsc::UnboundedSender<Msg>,
    /// Empty in a sealed room.
    doc: Doc,
    sealed: Option<Sealed>,
    epoch: u64,
    /// `None`: not built from Markdown yet.
    text: Option<String>,
    /// Tasker has compared its text with the document at least once since it was loaded.
    ready: bool,
    members: BTreeMap<u64, Member>,
    joining: Vec<Joining>,
    batch: Vec<(u64, u32, Bytes)>,
    /// The number of the last edit kept.
    last: i64,
    first_edit: Option<Instant>,
    last_edit: Instant,
    syncing: bool,
    sync_again: bool,
    asking: bool,
    ask_again: bool,
    /// Too long for Tasker to store.
    full: bool,
    /// Too large to go on.
    locked: bool,
    held: Option<Held>,
    news: Presence,
    flush_at: Option<Instant>,
    news_at: Option<Instant>,
    retry_at: Option<Instant>,
}

struct Held {
    until: Instant,
    /// From here on nothing more is taken.
    from: Instant,
    shut: bool,
    told: bool,
}

#[derive(Default)]
struct Presence {
    came: HashSet<u64>,
    moved: HashSet<u64>,
    left: HashSet<u64>,
}

/// The document is damaged or cannot be kept: everybody starts over from what is on disk.
struct Broken(String);

impl<E: std::error::Error> From<E> for Broken {
    fn from(e: E) -> Self {
        Self(e.to_string())
    }
}

fn person(id: u64, c: &Conn) -> Value {
    json!([id, *c.name.lock().unwrap(), c.avatar, c.user.is_none()])
}

pub async fn run(app: Arc<App>, id: String, tx: mpsc::UnboundedSender<Msg>, mut rx: mpsc::UnboundedReceiver<Msg>) {
    let mut room = match Room::load(app.clone(), id.clone(), tx) {
        Ok(r) => r,
        Err(Broken(e)) => {
            eprintln!("note {id}: cannot be loaded: {e}");
            return;
        }
    };
    room.sync();
    loop {
        let wake = room.wake();
        let result = tokio::select! {
            msg = rx.recv() => match msg {
                Some(msg) => room.handle(msg),
                None => return,
            },
            () = sleep_until(wake.unwrap_or_else(Instant::now)), if wake.is_some() => room.tick(),
        };
        if result.is_ok() {
            room.tell_held();
        }
        match result {
            // Nobody can send to it once it is off the list, so nothing gets lost.
            Ok(true) if app.close_room(&id, &rx) => return,
            // The note was gone, and somebody asks for it again.
            Ok(true) if !room.ready => room.sync(),
            Ok(_) => {}
            Err(Broken(e)) => {
                eprintln!("note {id}: starting over: {e}");
                return;
            }
        }
    }
}

impl Room {
    fn load(app: Arc<App>, id: String, tx: mpsc::UnboundedSender<Msg>) -> Result<Self, Broken> {
        let saved = tokio::task::block_in_place(|| app.store.load(&id))?;
        let doc = Doc::new();
        let (mut epoch, mut text, mut last) = (rand(), None, 0);
        let mut dirty = false;
        let mut sealed = None;
        if let Some(s) = saved {
            dirty = !s.edits.is_empty();
            (epoch, text) = (s.epoch, Some(s.text.clone()));
            last = s.edits.last().map_or(0, |e| e.0);
            if s.sealed {
                sealed = Some(Sealed::load(s));
            } else {
                let mut t = doc.transact_mut();
                t.apply_update(Update::decode_v1(&s.state)?)?;
                for (_, data) in &s.edits {
                    t.apply_update(Update::decode_v1(data)?)?;
                }
            }
        }
        let now = Instant::now();
        // Opened during a pause: nobody has written in it yet.
        let held = app.held_until(&id).map(|until| Held { until: until.into(), from: now, shut: true, told: false });
        Ok(Self {
            held,
            app, id, tx, doc, sealed, epoch, text, last,
            ready: false,
            members: BTreeMap::new(),
            joining: vec![],
            batch: vec![],
            first_edit: dirty.then_some(now),
            last_edit: now,
            syncing: false,
            sync_again: false,
            asking: false,
            ask_again: false,
            full: false,
            locked: false,
            news: Presence::default(),
            flush_at: None,
            news_at: None,
            retry_at: None,
        })
    }

    fn save_at(&self) -> Option<Instant> {
        let first = self.first_edit.filter(|_| !self.syncing && self.retry_at.is_none() && !self.has_job())?;
        if let Some(h) = &self.held {
            return Some(h.from);
        }
        Some(if self.members.is_empty() { first } else { (self.last_edit + QUIET).min(first + LATEST) })
    }

    fn wake(&self) -> Option<Instant> {
        let held = self.held.as_ref().map(|h| if h.shut { h.until } else { h.from });
        [self.flush_at, self.news_at, self.retry_at, self.save_at(), self.job_until(), held].into_iter().flatten().min()
    }

    /// `true`: nobody needs the room any more.
    fn idle(&self) -> bool {
        self.ready && self.members.is_empty() && self.joining.is_empty() && self.batch.is_empty()
            && self.first_edit.is_none() && !self.syncing && !self.asking && !self.has_job()
    }

    fn tick(&mut self) -> Result<bool, Broken> {
        let now = Instant::now();
        let due = |at: Option<Instant>| at.is_some_and(|at| at <= now);
        if due(self.flush_at) {
            self.flush()?;
        }
        if due(self.held.as_ref().filter(|h| !h.shut).map(|h| h.from)) {
            self.flush()?;
            if let Some(h) = &mut self.held {
                h.shut = true;
            }
            self.show_roles();
        }
        if due(self.held.as_ref().map(|h| h.until)) {
            self.held = None;
            self.show_roles();
        }
        if due(self.news_at) {
            self.tell_news();
        }
        if due(self.retry_at) {
            self.retry_at = None;
            if !self.ready || (self.first_edit.is_some() && self.sealed.is_none()) || self.sync_again {
                self.sync();
            }
            if self.ask_again || !self.joining.is_empty() {
                self.ask_roles();
            }
            self.try_again();
        }
        if due(self.job_until()) {
            self.drop_late_job();
            self.work();
        }
        if due(self.save_at()) {
            self.flush()?;
            if self.sealed.is_some() {
                self.work();
            } else {
                self.sync();
            }
        }
        Ok(self.idle())
    }

    fn handle(&mut self, msg: Msg) -> Result<bool, Broken> {
        match msg {
            Msg::Open { conn, epoch, sv, sealed } => {
                self.joining.retain(|j| j.conn.id != conn.id);
                self.joining.push(Joining { conn, epoch, sv, sealed });
                self.ask_roles();
            }
            Msg::Edit { conn, seq, data, sealed } => {
                if sealed == self.sealed.is_some() && self.members.get(&conn).is_some_and(|m| m.role == EDIT) && !self.locked && !self.held.as_ref().is_some_and(|h| h.shut) {
                    self.batch.push((conn, seq, data));
                    self.flush_at.get_or_insert(Instant::now() + EDITS);
                }
            }
            Msg::Cursor { conn, at } => {
                if let Some(m) = self.members.get_mut(&conn) {
                    m.at = at;
                    self.news.moved.insert(conn);
                    self.news_soon();
                }
            }
            Msg::Renamed { conn } => {
                if self.members.contains_key(&conn) {
                    self.news.came.insert(conn);
                    self.news_soon();
                }
            }
            Msg::Leave { conn } => {
                // What it sent before it left counts.
                self.flush()?;
                self.joining.retain(|j| j.conn.id != conn);
                self.remove(conn);
                self.work();
            }
            Msg::Done { conn, data } => {
                self.flush()?;
                self.handed_in(conn, &data);
            }
            Msg::Stored { job, answer } => {
                self.stored(job, answer)?;
            }
            Msg::Changed => self.sync(),
            Msg::Hold(until) => {
                let now = Instant::now();
                // Again: what was written in between, if there was a between, has to be handed in too.
                let (from, shut) = self.held.as_ref().map_or((now + GRACE, false), |h| (h.from, h.shut));
                self.held = Some(Held { until: until.into(), from, shut, told: false });
                if self.sealed.is_some() {
                    // Whoever can hand it in may have come in the meantime.
                    self.retry_at = None;
                }
                if !shut {
                    self.broadcast(wire::frame(wire::HOLD, &self.id, &[]), None);
                }
            }
            Msg::Release { forget } => {
                self.held = None;
                if forget {
                    self.start_over(None)?;
                    self.ready = false;
                    self.sync();
                } else {
                    self.show_roles();
                }
            }
            Msg::Access => self.ask_roles(),
            Msg::Linked => {
                self.retry_at = None;
                self.sync();
                self.ask_roles();
            }
            Msg::Roles(roles) => self.roles(roles),
            Msg::Synced { answer, upto, epoch } => {
                if epoch != self.epoch {
                    // Asked about a document that has started over since.
                    self.syncing = false;
                    self.sync();
                } else if !self.synced(answer, upto)? {
                    return Ok(true);
                }
            }
        }
        Ok(self.idle())
    }

    fn remove(&mut self, conn: u64) {
        if self.members.remove(&conn).is_some() {
            self.lost_worker(conn);
            self.news.came.remove(&conn);
            self.news.moved.remove(&conn);
            self.news.left.insert(conn);
            self.news_soon();
        }
    }

    /* ---------------------------------------------------------------- Edits */

    fn flush(&mut self) -> Result<(), Broken> {
        self.flush_at = None;
        let batch = std::mem::take(&mut self.batch);
        if self.sealed.is_some() {
            return self.flush_sealed(batch);
        }
        let mut good = Vec::with_capacity(batch.len());
        let mut acks: BTreeMap<u64, u32> = BTreeMap::new();
        {
            let mut t = self.doc.transact_mut();
            for (conn, seq, data) in &batch {
                match Update::decode_v1(data).map(|u| t.apply_update(u)) {
                    Ok(Ok(())) => {
                        good.push(data);
                        acks.insert(*conn, *seq);
                    }
                    _ => {
                        if let Some(m) = self.members.get(conn) {
                            m.conn.close();
                        }
                    }
                }
            }
        }
        if good.is_empty() {
            return Ok(());
        }
        let merged = if let [one] = good[..] { one.to_vec() } else { merge_updates_v1(&good)? };
        self.last = tokio::task::block_in_place(|| self.app.store.append(&self.id, &merged))?;
        // Kept: now it may be confirmed and shown to the others.
        self.last_edit = Instant::now();
        self.first_edit.get_or_insert(self.last_edit);
        let only = if acks.len() == 1 { acks.keys().next().copied() } else { None };
        self.broadcast(wire::frame(wire::EDIT, &self.id, &[&merged]), only);
        for (conn, seq) in acks {
            if let Some(m) = self.members.get(&conn) {
                m.conn.send(Message::Binary(wire::frame(wire::ACK, &self.id, &[&seq.to_be_bytes()])));
            }
        }
        Ok(())
    }

    fn broadcast(&self, data: Bytes, except: Option<u64>) {
        for (id, m) in &self.members {
            if Some(*id) != except {
                m.conn.send(Message::Binary(data.clone()));
            }
        }
    }

    fn say(&self, value: &Value) {
        let text: axum::extract::ws::Utf8Bytes = value.to_string().into();
        for m in self.members.values() {
            m.conn.send(Message::Text(text.clone()));
        }
    }

    /* ------------------------------------------------------------- Markdown */

    /// Lets Tasker compare: it stores what was written here and answers with what was written there.
    fn sync(&mut self) {
        if self.syncing {
            self.sync_again = true;
            return;
        }
        self.syncing = true;
        self.sync_again = false;
        let known = self.sealed.is_none() && self.text.is_some();
        let state = known.then(|| B64.encode(self.state()));
        let text = self.text.as_ref().filter(|_| known);
        let question = json!({ "t": "sync", "doc": self.id, "state": state, "text": text });
        let (app, tx, upto, epoch) = (self.app.clone(), self.tx.clone(), self.last, self.epoch);
        tokio::spawn(async move {
            let answer = app.link.ask(question).await;
            let _ = tx.send(Msg::Synced { answer, upto, epoch });
        });
    }

    fn state(&self) -> Vec<u8> {
        self.doc.transact().encode_state_as_update_v1(&StateVector::default())
    }

    /// `false`: the note is gone, and so is the room.
    fn synced(&mut self, answer: Option<Value>, upto: i64) -> Result<bool, Broken> {
        self.syncing = false;
        let Some(answer) = answer.filter(|a| a["error"].is_null()) else {
            self.retry_at = Some(Instant::now() + AGAIN);
            return Ok(true);
        };
        if answer["gone"] == true {
            tokio::task::block_in_place(|| self.app.store.forget(&[&self.id]))?;
            let gone = Message::Binary(wire::frame(wire::GONE, &self.id, &[]));
            for conn in self.members.values().map(|m| &m.conn).chain(self.joining.iter().map(|j| &j.conn)) {
                conn.send(gone.clone());
            }
            self.members.clear();
            self.joining.clear();
            self.batch.clear();
            self.ready = false;
            self.first_edit = None;
            self.asking = false;
            // Whoever opens it from now on gets a new room, which asks again.
            self.text = None;
            self.epoch = rand();
            self.doc = Doc::new();
            self.sealed = None;
            return Ok(false);
        }
        if answer["sealed"] == true {
            self.synced_sealed(answer["text"].as_str().unwrap_or_default())?;
            if self.sync_again {
                self.sync();
            }
            return Ok(true);
        }
        if self.sealed.is_some() {
            // Not encrypted any more. The answer holds a new document made from the readable text.
            self.start_over(None)?;
        }
        if let Some(data) = answer["data"].as_str() {
            let data = B64.decode(data)?;
            self.doc.transact_mut().apply_update(Update::decode_v1(&data)?)?;
            self.broadcast(wire::frame(wire::EDIT, &self.id, &[&data]), None);
        }
        let text = answer["text"].as_str().unwrap_or_default();
        let state = self.state();
        tokio::task::block_in_place(|| self.app.store.save(&self.id, self.epoch, &state, text, upto, false))?;
        self.text = Some(text.to_owned());
        self.first_edit = (self.last > upto).then_some(self.last_edit);

        self.say_full(answer["full"] == true || state.len() > MAX_STATE);
        self.lock_if(state.len());
        self.ready = true;
        self.ask_roles();
        if self.sync_again {
            self.sync();
        }
        Ok(true)
    }

    /// Tells everybody anew what they may do. Whoever may write again asks for the document, so nothing is missed.
    fn show_roles(&self) {
        for m in self.members.values() {
            m.conn.send(Message::Binary(wire::frame(wire::ROLE, &self.id, &[&[self.shown(m.role)]])));
        }
    }

    const fn shown(&self, role: u8) -> u8 {
        if self.locked || self.held.is_some() { VIEW } else { role }
    }

    /// In a pause: Tasker has everything that was written here. Not if the text is too long for it.
    fn tell_held(&mut self) {
        let handed_in = self.ready && self.batch.is_empty() && self.first_edit.is_none() && !self.syncing && !self.has_job() && !self.full;
        if handed_in && let Some(h) = self.held.as_mut().filter(|h| h.shut && !h.told) {
            h.told = true;
            self.app.tell_held(std::slice::from_ref(&self.id));
        }
    }

    fn say_full(&mut self, full: bool) {
        if full != self.full {
            self.full = full;
            self.say(&json!({ "full": { "doc": self.id, "on": full } }));
        }
    }

    fn lock_if(&mut self, size: usize) {
        if size > MAX_STATE && !self.locked {
            self.locked = true;
            self.broadcast(wire::frame(wire::ROLE, &self.id, &[&[VIEW]]), None);
        }
    }

    /* --------------------------------------------------------------- Access */

    fn ask_roles(&mut self) {
        if self.members.is_empty() && self.joining.is_empty() {
            return;
        }
        if self.asking {
            self.ask_again = true;
            return;
        }
        self.asking = true;
        self.ask_again = false;
        let conns = self.members.values().map(|m| &m.conn).chain(self.joining.iter().map(|j| &j.conn));
        let users: Vec<Option<String>> = conns.map(|c| c.user.clone()).collect::<HashSet<_>>().into_iter().collect();
        let question = json!({ "t": "roles", "doc": self.id, "users": users });
        let (app, tx) = (self.app.clone(), self.tx.clone());
        tokio::spawn(async move {
            let answer = app.link.ask(question).await;
            let roles = answer.as_ref().and_then(|a| a["roles"].as_array()).filter(|r| r.len() == users.len());
            let roles = roles.map(|r| users.into_iter().zip(r.iter().map(|r| r.as_u64().unwrap_or(0) as u8)).collect());
            let _ = tx.send(Msg::Roles(roles));
        });
    }

    fn roles(&mut self, roles: Option<HashMap<Option<String>, u8>>) {
        self.asking = false;
        let Some(roles) = roles else {
            // Until Tasker answers, nobody new gets in and everybody else keeps what they have.
            self.ask_again = true;
            self.retry_at = Some(Instant::now() + AGAIN);
            return;
        };
        let gone = Message::Binary(wire::frame(wire::GONE, &self.id, &[]));
        let mut out = vec![];
        for (id, m) in &mut self.members {
            match roles.get(&m.conn.user) {
                Some(0) => out.push(*id),
                Some(&role) if role != m.role => {
                    m.role = role;
                    let shown = if self.locked || self.held.is_some() { VIEW } else { role };
                    m.conn.send(Message::Binary(wire::frame(wire::ROLE, &self.id, &[&[shown]])));
                }
                _ => {}
            }
        }
        for id in out {
            if let Some(m) = self.members.get(&id) {
                m.conn.send(gone.clone());
            }
            self.remove(id);
        }
        if self.ready {
            for j in std::mem::take(&mut self.joining) {
                match roles.get(&j.conn.user) {
                    Some(0) => j.conn.send(gone.clone()),
                    // Has not heard yet that encryption was turned on or off.
                    Some(_) if j.sealed != self.sealed.is_some() => j.conn.send(gone.clone()),
                    Some(&role) => self.admit(j, role),
                    // Came while the question was on its way.
                    None => self.joining.push(j),
                }
            }
        }
        if self.ask_again || (self.ready && !self.joining.is_empty()) {
            self.ask_roles();
        }
        self.work();
    }

    fn sync_frame(&self, j: &Joining, role: u8) -> Bytes {
        // A copy from before the document was built anew must not be merged: it would double the text.
        let none = StateVector::default();
        let theirs = if j.epoch == self.epoch { &j.sv } else { &none };
        let (sv, diff) = {
            let t = self.doc.transact();
            (t.state_vector().encode_v1(), t.encode_state_as_update_v1(theirs))
        };
        let shown = self.shown(role);
        let len = (sv.len() as u32).to_be_bytes();
        wire::frame(wire::SYNC, &self.id, &[&[shown], &self.epoch.to_be_bytes(), &len, &sv, &diff])
    }

    fn admit(&mut self, j: Joining, role: u8) {
        let hello = self.greeting(role).unwrap_or_else(|| self.sync_frame(&j, role));
        j.conn.send(Message::Binary(hello));
        let set: Vec<Value> = self.members.iter().map(|(id, m)| person(*id, &m.conn)).collect();
        let at: Vec<Value> = self.members.iter().filter(|(_, m)| m.at.is_some()).map(|(id, m)| json!([id, m.at])).collect();
        let all = json!({ "people": { "doc": self.id, "all": true, "set": set, "at": at, "left": [] } });
        j.conn.send(Message::Text(all.to_string().into()));
        if self.full {
            j.conn.send(Message::Text(json!({ "full": { "doc": self.id, "on": true } }).to_string().into()));
        }
        if self.sealed.is_some() && role == EDIT {
            // Somebody who can do what is waiting: at once, not at the next attempt.
            self.retry_at = None;
        }
        self.news.came.insert(j.conn.id);
        self.news.left.remove(&j.conn.id);
        self.members.insert(j.conn.id, Member { conn: j.conn, role, at: None });
        self.news_soon();
    }

    /* -------------------------------------------------------------- Cursors */

    fn news_soon(&mut self) {
        self.news_at.get_or_insert(Instant::now() + CURSORS);
    }

    fn tell_news(&mut self) {
        self.news_at = None;
        let news = std::mem::take(&mut self.news);
        let set: Vec<Value> = news.came.iter().filter_map(|id| Some(person(*id, &self.members.get(id)?.conn))).collect();
        let at: Vec<Value> = news.moved.iter().filter_map(|id| Some(json!([id, self.members.get(id)?.at]))).collect();
        self.say(&json!({ "people": { "doc": self.id, "set": set, "at": at, "left": news.left } }));
    }
}

/// Only has to differ from one time to the next.
fn rand() -> u64 {
    use std::hash::{BuildHasher, RandomState};
    RandomState::new().hash_one(std::time::SystemTime::now())
}
