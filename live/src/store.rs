//! `live.db`: every confirmed edit, until Tasker has the note as Markdown.

use std::path::Path;
use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension, Result, params};

pub struct Store(Mutex<Connection>);

/// A document as it was last put together, and what was written since.
pub struct Saved {
    /// Changes when a document is built anew from Markdown. Copies with another epoch must not be merged.
    pub epoch: u64,
    pub state: Vec<u8>,
    /// The Markdown that `state` stood for when Tasker last had both.
    pub text: String,
    pub edits: Vec<(i64, Vec<u8>)>,
    /// Of an encrypted project: `state`, `text` and `edits` are all sealed.
    pub sealed: bool,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        Self::with(Connection::open(path)?)
    }

    fn with(db: Connection) -> Result<Self> {
        db.pragma_update(None, "journal_mode", "WAL")?;
        // A confirmed edit also survives a power cut.
        db.pragma_update(None, "synchronous", "FULL")?;
        // What is deleted is overwritten: the readable text of a project must not stay behind once it is encrypted.
        db.pragma_update(None, "secure_delete", "ON")?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS doc (id TEXT PRIMARY KEY, epoch INTEGER NOT NULL, state BLOB NOT NULL, text TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS edit (n INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL, data BLOB NOT NULL);
             CREATE INDEX IF NOT EXISTS edit_doc ON edit (doc, n);",
        )?;
        if db.prepare("SELECT sealed FROM doc").is_err() {
            db.execute_batch("ALTER TABLE doc ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0")?;
        }
        Ok(Self(Mutex::new(db)))
    }

    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn load(&self, id: &str) -> Result<Option<Saved>> {
        let db = self.db();
        let row = db
            .query_row("SELECT epoch, state, text, sealed FROM doc WHERE id = ?", [id], |r| {
                Ok((r.get::<_, i64>(0)? as u64, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .optional()?;
        let Some((epoch, state, text, sealed)) = row else { return Ok(None) };
        let edits = db
            .prepare("SELECT n, data FROM edit WHERE doc = ? ORDER BY n")?
            .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_>>()?;
        Ok(Some(Saved { epoch, state, text, edits, sealed }))
    }

    /// Keeps an edit and returns its number.
    pub fn append(&self, id: &str, data: &[u8]) -> Result<i64> {
        self.append_all(id, &[data])
    }

    /// Keeps edits, all or none, and returns the number of the first. The others follow without a gap.
    pub fn append_all(&self, id: &str, edits: &[&[u8]]) -> Result<i64> {
        let mut db = self.db();
        let tx = db.transaction()?;
        for data in edits {
            tx.prepare_cached("INSERT INTO edit (doc, data) VALUES (?, ?)")?.execute(params![id, data])?;
        }
        let last = tx.last_insert_rowid();
        tx.commit()?;
        Ok(last + 1 - edits.len() as i64)
    }

    /// Puts the document together; edits up to `upto` are part of it and of the Markdown.
    pub fn save(&self, id: &str, epoch: u64, state: &[u8], text: &str, upto: i64, sealed: bool) -> Result<()> {
        let mut db = self.db();
        let tx = db.transaction()?;
        tx.execute(
            "INSERT INTO doc (id, epoch, state, text, sealed) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (id) DO UPDATE SET epoch = ?2, state = ?3, text = ?4, sealed = ?5",
            params![id, epoch as i64, state, text, sealed],
        )?;
        tx.execute("DELETE FROM edit WHERE doc = ? AND n <= ?", params![id, upto])?;
        tx.commit()
    }

    pub fn forget(&self, ids: &[&str]) -> Result<()> {
        let mut db = self.db();
        let tx = db.transaction()?;
        for id in ids {
            tx.prepare_cached("DELETE FROM doc WHERE id = ?")?.execute([id])?;
            tx.prepare_cached("DELETE FROM edit WHERE doc = ?")?.execute([id])?;
        }
        tx.commit()?;
        // The log of the database still has what was written before. It is emptied too.
        db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
    }

    /// Documents with edits that Tasker does not have yet.
    pub fn unsaved(&self) -> Result<Vec<String>> {
        self.db().prepare("SELECT DISTINCT doc FROM edit")?.query_map([], |r| r.get(0))?.collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_edits_until_they_are_saved() {
        let s = Store::with(Connection::open_in_memory().unwrap()).unwrap();
        assert!(s.load("n1").unwrap().is_none());
        s.save("n1", u64::MAX, b"state", "text", 0, false).unwrap();
        let first = s.append("n1", b"a").unwrap();
        s.append("n1", b"b").unwrap();
        s.append("n2", b"c").unwrap();
        s.save("n1", u64::MAX, b"state2", "text2", first, true).unwrap();

        let saved = s.load("n1").unwrap().unwrap();
        assert_eq!((saved.epoch, saved.state.as_slice(), saved.text.as_str()), (u64::MAX, &b"state2"[..], "text2"));
        assert_eq!(saved.edits.iter().map(|e| e.1.as_slice()).collect::<Vec<_>>(), [b"b"]);
        assert!(saved.sealed);
        let from = s.append_all("n1", &[b"d", b"e"]).unwrap();
        let kept = s.load("n1").unwrap().unwrap().edits;
        assert_eq!(kept[1..], [(from, b"d".to_vec()), (from + 1, b"e".to_vec())]);
        s.forget(&["n1"]).unwrap();
        assert!(s.load("n1").unwrap().is_none());
        assert_eq!(s.unsaved().unwrap(), ["n2"]);
    }
}
