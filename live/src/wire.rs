//! What browsers and this server say to each other about a document, as binary frames:
//! one byte for the kind, one for the length of the note's id, the id, then the content.
//! The other end is `src/client/live.ts`. Everything else goes as JSON text.

use axum::body::Bytes;

/// From the browser: epoch (8 bytes) and state vector of what it has.
pub const OPEN: u8 = 1;
/// Both ways: a Yjs update. From the browser with its number (4 bytes) in front.
pub const EDIT: u8 = 2;
/// From the browser: it does not show the note any more.
pub const CLOSE: u8 = 3;
/// To the browser: role, epoch, length of the state vector (4 bytes), state vector, missing update.
pub const SYNC: u8 = 1;
/// To the browser: edits up to this number (4 bytes) are kept.
pub const ACK: u8 = 4;
/// To the browser: the note cannot be opened (any more).
pub const GONE: u8 = 5;
/// To the browser: what it may do from now on.
pub const ROLE: u8 = 6;

/// To the browser: writing pauses for a moment. What is on its way still counts, unlike with `ROLE`.
pub const HOLD: u8 = 12;

/* Documents of encrypted projects. Kinds of their own, so that a client that does not know of
   encryption can neither read them nor write readable edits into them. */

/// From the browser: it has the key and wants the document.
pub const SEALED_OPEN: u8 = 10;
/// To the browser: role, epoch, whether there is a document, then with their lengths in front (4 bytes
/// each) the text it stands for, the text as it is now, the document and the edits since.
pub const SEALED_SYNC: u8 = 7;
/// Both ways, as `EDIT`: one sealed update.
pub const SEALED_EDIT: u8 = 9;
/// To the browser: a job. Bring document and text together and hand in both. Its number (4 bytes), whether there is
/// a document yet, the length of the text it stands for (4 bytes), that text, and the text as it is now.
pub const JOB: u8 = 8;
/// From the browser: number of the job, flags, then with their lengths document, text, and what is new in the document.
pub const DONE: u8 = 11;

pub fn frame(kind: u8, doc: &str, parts: &[&[u8]]) -> Bytes {
    let mut out = Vec::with_capacity(2 + doc.len() + parts.iter().map(|p| p.len()).sum::<usize>());
    out.push(kind);
    out.push(doc.len() as u8);
    out.extend_from_slice(doc.as_bytes());
    for p in parts {
        out.extend_from_slice(p);
    }
    out.into()
}

pub fn parse(data: &[u8]) -> Option<(u8, &str, &[u8])> {
    let (&kind, rest) = data.split_first()?;
    let (&len, rest) = rest.split_first()?;
    let (id, content) = rest.split_at_checked(len as usize)?;
    let id = std::str::from_utf8(id).ok()?;
    let plain = !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    plain.then_some((kind, id, content))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_survive_the_way_and_broken_ones_do_not() {
        assert_eq!(parse(&frame(EDIT, "n_1", &[b"ab", b"c"])), Some((EDIT, "n_1", &b"abc"[..])));
        assert_eq!(parse(&[]), None);
        assert_eq!(parse(&[1]), None);
        assert_eq!(parse(&[1, 9, b'x']), None);
        assert_eq!(parse(&[1, 0]), None);
        assert_eq!(parse(&[1, 1, 0xff]), None);
    }
}
