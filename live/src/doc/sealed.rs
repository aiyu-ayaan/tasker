//! Rooms of encrypted projects. This server cannot look into the document: it keeps the sealed
//! edits in order and passes them on. Whatever needs the text (building the document, merging a
//! text changed elsewhere, handing in the text after a pause) it gives as a job to one of the
//! people who may write. Edits, confirmations, roles and cursors work as in every other room.

use super::*;

/// Somebody who does not finish a job in this time loses it to the next one.
const PATIENCE: Duration = Duration::from_secs(15);
/// Edits nobody has handed in, and nobody there who could: ask this often.
const HELP: Duration = Duration::from_secs(5);

/// In a result: the text is too long to be stored as a page.
const FULL: u8 = 1;
/// In a result: could not be done, for example with another key.
const FAILED: u8 = 2;

#[derive(Default)]
pub struct Sealed {
    /// The document as it was last handed in. `built`: there is one.
    state: Bytes,
    built: bool,
    log: Vec<(i64, Bytes)>,
    /// The text as Tasker has it now; `Room::text` is the one the document stands for.
    now: String,
    job: Option<Job>,
    jobs: u32,
    /// Those who could not do it, until somebody could.
    failed: HashSet<u64>,
}

struct Job {
    id: u32,
    conn: u64,
    upto: i64,
    until: Instant,
    /// Handed in; Tasker is asked to store it.
    done: Option<Done>,
}

struct Done {
    full: bool,
    state: Bytes,
    text: String,
    delta: Bytes,
}

impl Sealed {
    pub fn load(saved: Saved) -> Self {
        Self {
            built: true,
            state: saved.state.into(),
            log: saved.edits.into_iter().map(|(n, d)| (n, d.into())).collect(),
            ..Self::default()
        }
    }

    fn size(&self) -> usize {
        self.state.len() + self.log.iter().map(|(_, d)| d.len()).sum::<usize>()
    }
}

const fn len(b: &[u8]) -> [u8; 4] {
    (b.len() as u32).to_be_bytes()
}

/// The parts of a result: job, flags, then state, text and what is new, each with its length in front.
fn parse_done(content: &Bytes) -> Option<(u32, u8, [Bytes; 3])> {
    let (id, rest) = content.split_first_chunk()?;
    let (&flags, mut rest) = rest.split_first()?;
    let mut parts = [const { Bytes::new() }; 3];
    for p in &mut parts {
        let (n, after) = rest.split_first_chunk()?;
        let (part, after) = after.split_at_checked(u32::from_be_bytes(*n) as usize)?;
        (*p, rest) = (content.slice_ref(part), after);
    }
    rest.is_empty().then_some((u32::from_be_bytes(*id), flags, parts))
}

impl Room {
    /// Tasker says that the project is encrypted. If the room was not, the readable document goes.
    pub(super) fn synced_sealed(&mut self, text: &str) -> Result<(), Broken> {
        if self.sealed.is_none() {
            self.start_over(Some(Sealed::default()))?;
        }
        self.ready = true;
        let Some(s) = &mut self.sealed else { return Ok(()) };
        let changed = s.now != text;
        text.clone_into(&mut s.now);
        // Whoever only reads shows the new text without a document, if nobody is there to merge it.
        if changed && !self.members.values().any(|m| m.role == EDIT) {
            self.greet_all();
        }
        self.ask_roles();
        self.work();
        Ok(())
    }

    /// Encryption was turned on or off: the document is built anew, and nobody keeps the old one.
    pub(super) fn start_over(&mut self, sealed: Option<Sealed>) -> Result<(), Broken> {
        tokio::task::block_in_place(|| self.app.store.forget(&self.id))?;
        let gone = Message::Binary(wire::frame(wire::GONE, &self.id, &[]));
        for m in self.members.values() {
            m.conn.send(gone.clone());
        }
        self.members.clear();
        self.batch.clear();
        self.sealed = sealed;
        self.text = None;
        self.first_edit = None;
        self.doc = Doc::new();
        self.epoch = rand();
        Ok(())
    }

    pub(super) fn flush_sealed(&mut self, batch: Vec<(u64, u32, Bytes)>) -> Result<(), Broken> {
        if batch.is_empty() {
            return Ok(());
        }
        let edits: Vec<&[u8]> = batch.iter().map(|(_, _, d)| d.as_ref()).collect();
        let first = tokio::task::block_in_place(|| self.app.store.append_all(&self.id, &edits))?;
        self.last_edit = Instant::now();
        self.first_edit.get_or_insert(self.last_edit);
        let mut acks: BTreeMap<u64, u32> = BTreeMap::new();
        for (n, (conn, seq, data)) in (first..).zip(batch) {
            self.last = n;
            self.broadcast(wire::frame(wire::SEALED_EDIT, &self.id, &[&data]), Some(conn));
            acks.insert(conn, seq);
            if let Some(s) = &mut self.sealed {
                s.log.push((n, data));
            }
        }
        for (conn, seq) in acks {
            if let Some(m) = self.members.get(&conn) {
                m.conn.send(Message::Binary(wire::frame(wire::ACK, &self.id, &[&seq.to_be_bytes()])));
            }
        }
        let size = self.sealed.as_ref().map_or(0, Sealed::size);
        self.lock_if(size);
        Ok(())
    }

    /// Everything there is: the browser finds out itself what it lacks and what is missing here.
    pub(super) fn greeting(&self, role: u8) -> Option<Bytes> {
        let s = self.sealed.as_ref()?;
        let base = self.text.as_deref().unwrap_or_default().as_bytes();
        let mut head = vec![if self.locked { VIEW } else { role }];
        head.extend(self.epoch.to_be_bytes());
        head.push(s.built.into());
        let mut parts: Vec<&[u8]> = vec![&head];
        let blobs: Vec<&[u8]> = [base, s.now.as_bytes(), &s.state].into_iter().chain(s.log.iter().map(|(_, d)| d.as_ref())).collect();
        let lens: Vec<[u8; 4]> = blobs.iter().map(|b| len(b)).collect();
        for (l, b) in lens.iter().zip(&blobs) {
            parts.extend([&l[..], b]);
        }
        Some(wire::frame(wire::SEALED_SYNC, &self.id, &parts))
    }

    fn greet_all(&self) {
        for m in self.members.values() {
            if let Some(hello) = self.greeting(m.role) {
                m.conn.send(Message::Binary(hello));
            }
        }
    }

    pub(super) fn job_until(&self) -> Option<Instant> {
        self.sealed.as_ref()?.job.as_ref().filter(|j| j.done.is_none()).map(|j| j.until)
    }

    pub(super) fn has_job(&self) -> bool {
        self.sealed.as_ref().is_some_and(|s| s.job.is_some())
    }

    /// Whoever had the job left: the next one gets it, without waiting.
    pub(super) fn lost_worker(&mut self, conn: u64) {
        if let Some(s) = &mut self.sealed
            && s.job.as_ref().is_some_and(|j| j.conn == conn && j.done.is_none())
        {
            s.job = None;
        }
    }

    pub(super) fn drop_late_job(&mut self) {
        if let Some(s) = &mut self.sealed
            && let Some(j) = s.job.take()
        {
            s.failed.insert(j.conn);
        }
    }

    /// Finds somebody for what has to be done with the text, if anything has.
    pub(super) fn work(&mut self) {
        let save = self.save_at().is_some_and(|at| at <= Instant::now());
        let Some(s) = &mut self.sealed else { return };
        if !self.ready || self.locked || s.job.is_some() || !(save || !s.built || self.text.as_ref() != Some(&s.now)) {
            return;
        }
        let able = |failed: &HashSet<u64>| self.members.iter().find(|(id, m)| m.role == EDIT && !failed.contains(id)).map(|(id, m)| (*id, m.conn.clone()));
        let Some((id, conn)) = able(&s.failed) else {
            // Everybody gets another chance later, for example with the right key.
            if !s.failed.is_empty() || self.first_edit.is_some() {
                self.retry_at.get_or_insert(Instant::now() + HELP);
            }
            if self.first_edit.is_some() && !self.members.values().any(|m| m.role == EDIT) {
                self.look_for_help();
            }
            return;
        };
        s.jobs += 1;
        s.job = Some(Job { id: s.jobs, conn: id, upto: self.last, until: Instant::now() + PATIENCE, done: None });
        // It has everything up to here: this goes the same way as the edits did.
        let base = self.text.as_deref().unwrap_or_default().as_bytes();
        let parts: [&[u8]; 5] = [&s.jobs.to_be_bytes(), &[s.built.into()], &len(base), base, s.now.as_bytes()];
        conn.send(Message::Binary(wire::frame(wire::JOB, &self.id, &parts)));
    }

    pub(super) fn try_again(&mut self) {
        if let Some(s) = &mut self.sealed {
            s.failed.clear();
        }
        self.work();
    }

    /// Nobody who may write has the page open. Somebody with the app open can still hand in what was written.
    fn look_for_help(&self) {
        let conns = self.app.signed_in();
        if conns.is_empty() {
            return;
        }
        let users: Vec<String> = conns.iter().filter_map(|c| c.user.clone()).collect::<HashSet<_>>().into_iter().collect();
        let question = json!({ "t": "roles", "doc": self.id, "users": users });
        let (app, id) = (self.app.clone(), self.id.clone());
        tokio::spawn(async move {
            let answer = app.link.ask(question).await;
            let roles: Vec<u64> = answer.iter().flat_map(|a| a["roles"].as_array()).flatten().filter_map(Value::as_u64).collect();
            let able: HashSet<&String> = users.iter().zip(roles).filter(|(_, r)| *r == u64::from(EDIT)).map(|(u, _)| u).collect();
            // All of them: some may not have the key. The room gives the job to one of those who come.
            for c in conns.iter().filter(|c| c.user.as_ref().is_some_and(|u| able.contains(u))) {
                c.send(Message::Text(json!({ "help": id }).to_string().into()));
            }
        });
    }

    pub(super) fn handed_in(&mut self, conn: u64, content: &Bytes) {
        let may = self.members.get(&conn).is_some_and(|m| m.role == EDIT);
        let Some((id, flags, [state, text, delta])) = parse_done(content) else { return };
        let Some(s) = &mut self.sealed else { return };
        // Too late, or somebody else has it by now: it was made on a copy, so nothing has to be taken back.
        let Some(job) = s.job.as_mut().filter(|j| may && j.id == id && j.conn == conn && j.done.is_none()) else { return };
        let text = String::from_utf8(text.into()).ok().filter(|_| flags & FAILED == 0 && !state.is_empty());
        let Some(text) = text else {
            s.job = None;
            s.failed.insert(conn);
            self.work();
            return;
        };
        job.done = Some(Done { full: flags & FULL != 0, state, text: text.clone(), delta });
        let question = json!({ "t": "store", "doc": self.id, "text": text, "was": s.now });
        let (app, tx) = (self.app.clone(), self.tx.clone());
        tokio::spawn(async move {
            let answer = app.link.ask(question).await;
            let _ = tx.send(Msg::Stored { job: id, answer });
        });
    }

    /// Tasker has the text, or another one by now. `false`: the page is gone.
    pub(super) fn stored(&mut self, job: u32, answer: Option<Value>) -> Result<bool, Broken> {
        let Some(s) = self.sealed.as_mut().filter(|s| s.job.as_ref().is_some_and(|j| j.id == job)) else { return Ok(true) };
        let Some(Job { upto, conn, done: Some(done), .. }) = s.job.take() else { return Ok(true) };
        if answer.as_ref().is_some_and(|a| !a["error"].is_null()) {
            // Tasker refused what was handed in: somebody else may do better.
            s.failed.insert(conn);
        }
        let Some(answer) = answer.filter(|a| a["error"].is_null()) else {
            self.retry_at = Some(Instant::now() + AGAIN);
            return Ok(true);
        };
        if answer["gone"] == true || answer["sealed"] != true {
            // Gone, or no longer encrypted: asking anew sorts out both.
            self.sync();
            return Ok(true);
        }
        answer["text"].as_str().unwrap_or_default().clone_into(&mut s.now);
        if answer["ok"] != true {
            // Changed in the meantime; that has to be merged first.
            self.work();
            return Ok(true);
        }
        let first = !s.built;
        s.failed.clear();
        (s.built, s.state) = (true, done.state);
        s.log.retain(|(n, _)| *n > upto);
        tokio::task::block_in_place(|| self.app.store.save(&self.id, self.epoch, &s.state, &done.text, upto, true))?;
        let size = s.size();
        self.text = Some(done.text);
        self.first_edit = (self.last > upto).then_some(self.last_edit);
        if first {
            self.greet_all();
        } else if !done.delta.is_empty() {
            self.broadcast(wire::frame(wire::SEALED_EDIT, &self.id, &[&done.delta]), None);
        }
        self.say_full(done.full || size > MAX_STATE);
        self.lock_if(size);
        // Tasker may have stored it a little differently: pictures of other projects became copies.
        self.work();
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_result_is_taken_apart_and_a_broken_one_refused() {
        let whole: Vec<u8> = [&7u32.to_be_bytes()[..], &[1], &len(b"st"), b"st", &len(b"text"), b"text", &len(b"")].concat();
        let (job, flags, [state, text, delta]) = parse_done(&Bytes::from(whole.clone())).unwrap();
        assert_eq!((job, flags, &state[..], &text[..], &delta[..]), (7, 1, &b"st"[..], &b"text"[..], &b""[..]));
        for n in 0..whole.len() {
            assert!(parse_done(&Bytes::from(whole[..n].to_vec())).is_none(), "cut at {n}");
        }
        assert!(parse_done(&Bytes::from([&whole[..], b"x"].concat())).is_none());
    }
}
