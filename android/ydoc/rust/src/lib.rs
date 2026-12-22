//! A page that several people write in, for the Android app: a Yjs document whose text is stored the way
//! `y-prosemirror` does it, so that the app and the browsers can write in the same page.
//!
//! The app hands over the whole page after each change (`set`), and only the difference goes into the
//! document. That is what the browser's binding does too (`updateYFragment`), and `update` below follows it.

mod jni;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use yrs::branch::BranchPtr;
use yrs::types::{Attrs, Delta};
use yrs::undo::{Options as UndoOptions, UndoManager};
use yrs::updates::{decoder::Decode, encoder::Encode};
use yrs::{
    Any, Assoc, Doc, IndexedSequence, Number, OffsetKind, Options, Out, ReadTxn, StateVector, StickyIndex, Text, Transact,
    TransactionMut, Update, Xml, XmlElementPrelim, XmlElementRef, XmlFragment, XmlFragmentRef, XmlOut,
    XmlTextPrelim, XmlTextRef,
};

/// `LIVE_FIELD` in `src/shared/live.ts`.
const FIELD: &str = "text";
const LOCAL: &str = "local";
const REMOTE: &str = "remote";

pub type Error = Box<dyn std::error::Error + Send + Sync>;

pub struct Page {
    doc: Doc,
    root: XmlFragmentRef,
    undo: UndoManager<()>,
    /// What was changed here and has not been taken yet.
    written: Arc<Mutex<Vec<Vec<u8>>>>,
}

impl Page {
    pub fn new() -> Self {
        let doc = Doc::with_options(Options { offset_kind: OffsetKind::Utf16, ..Options::default() });
        let root = doc.get_or_insert_xml_fragment(FIELD);
        let written = Arc::new(Mutex::new(Vec::new()));
        let out = written.clone();
        doc.observe_update_v1("page", move |txn, e| {
            if txn.origin() != Some(&REMOTE.into()) {
                out.lock().unwrap().push(e.update.clone());
            }
        })
        .expect("a new document can be observed");
        let mut undo = UndoManager::with_options(UndoOptions {
            tracked_origins: [LOCAL.into()].into_iter().collect(),
            ..UndoOptions::default()
        });
        undo.expand_scope(&doc, &root);
        Page { doc, root, undo, written }
    }

    pub fn apply(&self, update: &[u8]) -> Result<(), Error> {
        self.doc.transact_mut_with(REMOTE).apply_update(Update::decode_v1(update)?)?;
        Ok(())
    }

    pub fn state_vector(&self) -> Vec<u8> {
        self.doc.transact().state_vector().encode_v1()
    }

    /// What somebody with this state vector lacks.
    pub fn diff(&self, sv: &[u8]) -> Result<Vec<u8>, Error> {
        Ok(self.doc.transact().encode_state_as_update_v1(&StateVector::decode_v1(sv)?))
    }

    /// What was written here since the last call, as one update.
    pub fn take(&self) -> Result<Vec<u8>, Error> {
        let list = std::mem::take(&mut *self.written.lock().unwrap());
        Ok(match list.len() {
            0 => Vec::new(),
            1 => list.into_iter().next().unwrap_or_default(),
            _ => yrs::merge_updates_v1(&list)?,
        })
    }

    /// The page as ProseMirror's JSON.
    pub fn json(&self) -> Value {
        let txn = self.doc.transact();
        json!({ "type": "doc", "content": children(&txn, &self.root) })
    }

    pub fn set(&self, page: &Value) {
        let mut txn = self.doc.transact_mut_with(LOCAL);
        update_children(&mut txn, &self.root, &normalized(page));
    }

    pub fn undo(&mut self) -> bool {
        self.undo.undo_blocking()
    }

    pub fn redo(&mut self) -> bool {
        self.undo.redo_blocking()
    }

    /// Ends the step that undoing takes back in one go.
    pub fn stop_capturing(&mut self) {
        self.undo.reset();
    }

    /// A place in the text that stays with the letter beside it. `path` leads through the blocks.
    pub fn cursor(&self, path: &[u32], offset: u32) -> Option<String> {
        let txn = self.doc.transact();
        let mut at = child(&txn, &self.root, *path.first()?)?;
        for i in &path[1..] {
            at = child(&txn, &at.into_xml_element()?, *i)?;
        }
        let block = at.into_xml_element()?;
        let mut left = offset;
        let mut index = 0;
        for c in block.children(&txn) {
            let size = width(&txn, &c);
            if let XmlOut::Text(t) = &c {
                if left <= size {
                    return Some(B64.encode(t.sticky_index(&txn, left, Assoc::After)?.encode_v1()));
                }
            } else if left == 0 {
                break;
            }
            left = left.checked_sub(size)?;
            index += 1;
        }
        Some(B64.encode(block.sticky_index(&txn, index, Assoc::After)?.encode_v1()))
    }

    /// Where such a place is now: the path to the block, and the offset in it.
    pub fn locate(&self, cursor: &str) -> Option<(Vec<u32>, u32)> {
        let sticky = StickyIndex::decode_v1(&B64.decode(cursor).ok()?).ok()?;
        let txn = self.doc.transact();
        let at = sticky.get_offset(&txn)?;
        let mut path = Vec::new();
        find(&txn, &self.root, at.branch, at.index, &mut path).map(|offset| (path, offset))
    }
}

impl Default for Page {
    fn default() -> Self {
        Self::new()
    }
}

fn child<T: ReadTxn, F: XmlFragment>(txn: &T, of: &F, i: u32) -> Option<XmlOut> {
    of.get(txn, i)
}

/// How much room something takes in a line: a picture or a reference counts as one letter.
fn width<T: ReadTxn>(txn: &T, x: &XmlOut) -> u32 {
    match x {
        XmlOut::Text(t) => t.len(txn),
        _ => 1,
    }
}

fn find<T: ReadTxn, F: XmlFragment>(txn: &T, of: &F, target: BranchPtr, index: u32, path: &mut Vec<u32>) -> Option<u32> {
    let mut before = 0;
    for (i, c) in of.children(txn).enumerate() {
        match &c {
            XmlOut::Text(t) => {
                if BranchPtr::from(t.as_ref() as &yrs::branch::Branch) == target {
                    return Some(before + index);
                }
            }
            XmlOut::Element(e) => {
                path.push(i as u32);
                if BranchPtr::from(e.as_ref() as &yrs::branch::Branch) == target {
                    return Some(e.children(txn).take(index as usize).map(|k| width(txn, &k)).sum());
                }
                if let Some(at) = find(txn, e, target, index, path) {
                    return Some(at);
                }
                path.pop();
            }
            XmlOut::Fragment(_) => {}
        }
        before += width(txn, &c);
    }
    None
}

/* ------------------------------------------------------------ Reading */

fn children<T: ReadTxn, F: XmlFragment>(txn: &T, of: &F) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for c in of.children(txn) {
        match c {
            XmlOut::Element(e) => {
                let mut node = Map::new();
                node.insert("type".into(), json!(e.tag().as_ref()));
                let attrs = attributes(txn, &e);
                if !attrs.is_empty() {
                    node.insert("attrs".into(), Value::Object(attrs));
                }
                let kids = children(txn, &e);
                if !kids.is_empty() {
                    node.insert("content".into(), Value::Array(kids));
                }
                out.push(Value::Object(node));
            }
            XmlOut::Text(t) => {
                for (text, marks) in runs(txn, &t) {
                    // Two texts side by side read as one.
                    if let Some(last) = out.last_mut().filter(|l| l["type"] == "text" && l.get("marks") == marks_json(&marks).as_ref()) {
                        let joined = format!("{}{}", last["text"].as_str().unwrap_or_default(), text);
                        last["text"] = json!(joined);
                        continue;
                    }
                    let mut node = json!({ "type": "text", "text": text });
                    if let Some(m) = marks_json(&marks) {
                        node["marks"] = m;
                    }
                    out.push(node);
                }
            }
            XmlOut::Fragment(_) => {}
        }
    }
    out
}

fn attributes<T: ReadTxn>(txn: &T, e: &XmlElementRef) -> Map<String, Value> {
    e.attributes(txn)
        .filter_map(|(k, v)| match v {
            Out::Any(a) => Some((k.to_string(), from_any(&a))),
            _ => None,
        })
        .collect()
}

type Marks = Vec<(String, Any)>;

fn runs<T: ReadTxn>(txn: &T, t: &XmlTextRef) -> Vec<(String, Marks)> {
    t.diff(txn, |_| ())
        .into_iter()
        .filter_map(|d| match d.insert {
            Out::Any(Any::String(s)) => {
                let mut marks: Marks = d
                    .attributes
                    .map(|a| a.into_iter().filter(|(_, v)| *v != Any::Null).map(|(k, v)| (k.to_string(), v)).collect())
                    .unwrap_or_default();
                marks.sort_by(|a, b| a.0.cmp(&b.0));
                Some((s.to_string(), marks))
            }
            _ => None,
        })
        .collect()
}

/// Marks that may lie over each other carry a hash in their name: `linked--Ab3dE6gH`.
fn mark_name(attr: &str) -> &str {
    match attr.len().checked_sub(10) {
        Some(at) if attr.is_char_boundary(at) && attr[at..].starts_with("--") => &attr[..at],
        _ => attr,
    }
}

fn marks_json(marks: &Marks) -> Option<Value> {
    (!marks.is_empty()).then(|| marks.iter().map(|(k, v)| json!({ "type": mark_name(k), "attrs": from_any(v) })).collect())
}

fn from_any(a: &Any) -> Value {
    match a {
        Any::Null | Any::Undefined | Any::Buffer(_) => Value::Null,
        Any::Bool(b) => json!(b),
        Any::Number(Number::Int(n)) => json!(n),
        Any::Number(Number::Float(n)) if n.fract() == 0.0 && n.abs() < 9e15 => json!(*n as i64),
        Any::Number(Number::Float(n)) => json!(n),
        Any::String(s) => json!(s.as_ref()),
        Any::Array(l) => l.iter().map(from_any).collect(),
        Any::Map(m) => Value::Object(m.iter().map(|(k, v)| (k.clone(), from_any(v))).collect()),
    }
}

fn to_any(v: &Value) -> Any {
    match v {
        Value::Null => Any::Null,
        Value::Bool(b) => Any::Bool(*b),
        Value::Number(n) => Any::Number(match n.as_i64() {
            Some(i) => Number::Int(i),
            None => Number::Float(n.as_f64().unwrap_or_default()),
        }),
        Value::String(s) => Any::from(s.as_str()),
        Value::Array(l) => Any::from(l.iter().map(to_any).collect::<Vec<_>>()),
        Value::Object(m) => Any::from(m.iter().map(|(k, v)| (k.clone(), to_any(v))).collect::<HashMap<_, _>>()),
    }
}

/* ------------------------------------------------------------ Writing */

/// Pieces of text in a row belong together: Yjs keeps them in one text.
enum Part<'a> {
    Text(Vec<&'a Value>),
    Node(&'a Value),
}

fn normalized(node: &Value) -> Vec<Part<'_>> {
    let mut out = Vec::new();
    for n in node["content"].as_array().into_iter().flatten() {
        if n["type"] != "text" {
            out.push(Part::Node(n));
        } else if let Some(Part::Text(t)) = out.last_mut() {
            t.push(n);
        } else {
            out.push(Part::Text(vec![n]));
        }
    }
    out
}

fn no_attrs() -> &'static Map<String, Value> {
    static EMPTY: std::sync::OnceLock<Map<String, Value>> = std::sync::OnceLock::new();
    EMPTY.get_or_init(Map::new)
}

fn attrs_of(node: &Value) -> &Map<String, Value> {
    node["attrs"].as_object().unwrap_or_else(|| no_attrs())
}

/// Numbers can be written as 1 and as 1.0.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Object(x), Value::Object(y)) => same_attrs(x, y),
        _ => a == b,
    }
}

fn same_attrs(a: &Map<String, Value>, b: &Map<String, Value>) -> bool {
    let set = |m: &Map<String, Value>| m.values().filter(|v| !v.is_null()).count();
    set(a) == set(b) && a.iter().filter(|(_, v)| !v.is_null()).all(|(k, v)| b.get(k).is_some_and(|w| same(v, w)))
}

fn marks_of(node: &Value) -> &[Value] {
    node["marks"].as_array().map(Vec::as_slice).unwrap_or_default()
}

fn equal_text(txn: &TransactionMut, y: &XmlTextRef, p: &[&Value]) -> bool {
    let have = runs(txn, y);
    have.len() == p.len()
        && have.iter().zip(p).all(|((text, marks), n)| {
            let want = marks_of(n);
            n["text"] == text.as_str()
                && marks.len() == want.len()
                && marks.iter().all(|(k, v)| {
                    let v = from_any(v);
                    want.iter().any(|m| {
                        m["type"] == mark_name(k) && same_attrs(attrs_of(m), v.as_object().unwrap_or_else(|| no_attrs()))
                    })
                })
        })
}

fn equal(txn: &TransactionMut, y: &XmlOut, p: &Part) -> bool {
    match (y, p) {
        (XmlOut::Text(t), Part::Text(n)) => equal_text(txn, t, n),
        (XmlOut::Element(e), Part::Node(n)) => {
            let parts = normalized(n);
            matches_name(e, n)
                && e.len(txn) as usize == parts.len()
                && same_attrs(attrs_of(n), &attributes(txn, e))
                && e.children(txn).zip(&parts).all(|(c, q)| equal(txn, &c, q))
        }
        _ => false,
    }
}

fn matches_name(e: &XmlElementRef, n: &Value) -> bool {
    n["type"] == e.tag().as_ref()
}

fn update_children<F: XmlFragment>(txn: &mut TransactionMut, y: &F, parts: &[Part]) {
    let kids: Vec<XmlOut> = y.children(txn).collect();
    let (yn, pn) = (kids.len(), parts.len());
    let min = yn.min(pn);
    let mut left = 0;
    while left < min && equal(txn, &kids[left], &parts[left]) {
        left += 1;
    }
    let mut right = 0;
    while left + right < min && equal(txn, &kids[yn - right - 1], &parts[pn - right - 1]) {
        right += 1;
    }
    while yn > left + right && pn > left + right {
        let (ly, lp) = (&kids[left], &parts[left]);
        let (ry, rp) = (&kids[yn - right - 1], &parts[pn - right - 1]);
        if let (XmlOut::Text(t), Part::Text(p)) = (ly, lp) {
            if !equal_text(txn, t, p) {
                update_text(txn, t, p);
            }
            left += 1;
            continue;
        }
        let mut l = matching(ly, lp);
        let mut r = matching(ry, rp);
        if let (Some(a), Some(b)) = (l, r) {
            // Whichever has more in common with what is there is the one that was changed.
            if likeness(txn, a.0, a.1) < likeness(txn, b.0, b.1) { l = None } else { r = None }
        }
        if let Some((e, n)) = l {
            update_element(txn, e, n);
            left += 1;
        } else if let Some((e, n)) = r {
            update_element(txn, e, n);
            right += 1;
        } else {
            y.remove_range(txn, left as u32, 1);
            insert(txn, y, left as u32, lp);
            left += 1;
        }
    }
    let gone = yn - left - right;
    if let (1, 0, Some(XmlOut::Text(t))) = (yn, pn, kids.first()) {
        // Only the letters go, so that what others write into it stays.
        let len = t.len(txn);
        t.remove_range(txn, 0, len);
    } else if gone > 0 {
        y.remove_range(txn, left as u32, gone as u32);
    }
    for (i, p) in parts.iter().enumerate().take(pn - right).skip(left) {
        insert(txn, y, i as u32, p);
    }
}

fn matching<'a>(y: &'a XmlOut, p: &Part<'a>) -> Option<(&'a XmlElementRef, &'a Value)> {
    match (y, p) {
        (XmlOut::Element(e), Part::Node(n)) if matches_name(e, n) => Some((e, n)),
        _ => None,
    }
}

fn likeness(txn: &TransactionMut, e: &XmlElementRef, n: &Value) -> usize {
    let kids: Vec<XmlOut> = e.children(txn).collect();
    let parts = normalized(n);
    let min = kids.len().min(parts.len());
    let left = (0..min).take_while(|&i| equal(txn, &kids[i], &parts[i])).count();
    let right =
        (0..min - left).take_while(|&i| equal(txn, &kids[kids.len() - i - 1], &parts[parts.len() - i - 1])).count();
    left + right
}

fn update_element(txn: &mut TransactionMut, e: &XmlElementRef, n: &Value) {
    let have = attributes(txn, e);
    let want = attrs_of(n);
    for (k, v) in want.iter().filter(|(_, v)| !v.is_null()) {
        if !have.get(k).is_some_and(|h| same(h, v)) {
            e.insert_attribute(txn, k.as_str(), to_any(v));
        }
    }
    for k in have.keys().filter(|k| want.get(*k).is_none_or(Value::is_null)) {
        e.remove_attribute(txn, k);
    }
    update_children(txn, e, &normalized(n));
}

fn insert<F: XmlFragment>(txn: &mut TransactionMut, y: &F, at: u32, p: &Part) {
    match p {
        Part::Text(nodes) => {
            let t = y.insert(txn, at, XmlTextPrelim::new(""));
            t.apply_delta(txn, nodes.iter().map(|n| {
                Delta::Inserted(Any::from(text_of(n)), Some(Box::new(attributes_for(n, &Attrs::new()))))
            }));
        }
        Part::Node(n) => {
            let e = y.insert(txn, at, XmlElementPrelim::empty(n["type"].as_str().unwrap_or("paragraph")));
            for (k, v) in attrs_of(n).iter().filter(|(_, v)| !v.is_null()) {
                e.insert_attribute(txn, k.as_str(), to_any(v));
            }
            for (i, q) in normalized(n).iter().enumerate() {
                insert(txn, &e, i as u32, q);
            }
        }
    }
}

fn text_of(n: &Value) -> &str {
    n["text"].as_str().unwrap_or_default()
}

fn attributes_for(n: &Value, base: &Attrs) -> Attrs {
    let mut out = base.clone();
    for m in marks_of(n) {
        let name = m["type"].as_str().unwrap_or_default();
        let key = if name == "linked" { format!("{name}--{}", hash(m)) } else { name.into() };
        out.insert(key.into(), to_any(&Value::Object(attrs_of(m).clone())));
    }
    out
}

/// `hashOfJSON` in y-prosemirror. The order of the keys counts, so it is written out: only `linked` needs it.
fn hash(mark: &Value) -> String {
    let attrs = Any::from(HashMap::from([("ref".to_string(), to_any(&mark["attrs"]["ref"]))]));
    let mut bytes = vec![118, 2, 4];
    bytes.extend(b"type");
    Any::from(mark["type"].as_str().unwrap_or_default()).encode(&mut bytes);
    bytes.push(5);
    bytes.extend(b"attrs");
    attrs.encode(&mut bytes);
    let mut digest = Sha256::digest(&bytes).to_vec();
    for i in 6..digest.len() {
        digest[i % 6] ^= digest[i];
    }
    B64.encode(&digest[..6])
}

fn update_text(txn: &mut TransactionMut, t: &XmlTextRef, nodes: &[&Value]) {
    let have = runs(txn, t);
    // Marks that are gone have to be taken back explicitly.
    let mut none = Attrs::new();
    for (k, _) in have.iter().flat_map(|(_, m)| m) {
        none.insert(k.as_str().into(), Any::Null);
    }
    let old: Vec<u16> = have.iter().flat_map(|(s, _)| s.encode_utf16()).collect();
    let new: Vec<u16> = nodes.iter().flat_map(|n| text_of(n).encode_utf16()).collect();
    let low = |u: Option<&u16>| u.is_some_and(|u| (0xDC00..0xE000).contains(u));
    let max = old.len().min(new.len());
    let mut a = (0..max).take_while(|&i| old[i] == new[i]).count();
    // Never between the two halves of an emoji.
    if a > 0 && (low(old.get(a)) || low(new.get(a))) {
        a -= 1;
    }
    let mut b = (0..max - a).take_while(|&i| old[old.len() - i - 1] == new[new.len() - i - 1]).count();
    if b > 0 && (low(old.get(old.len() - b)) || low(new.get(new.len() - b))) {
        b -= 1;
    }
    if old.len() > a + b {
        t.remove_range(txn, a as u32, (old.len() - a - b) as u32);
    }
    if new.len() > a + b {
        t.insert(txn, a as u32, &String::from_utf16_lossy(&new[a..new.len() - b]));
    }
    t.apply_delta(txn, nodes.iter().map(|n| {
        Delta::<Any>::Retain(text_of(n).encode_utf16().count() as u32, Some(Box::new(attributes_for(n, &none))))
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(text: &str) -> Value {
        json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] })
    }
    fn doc(blocks: Vec<Value>) -> Value {
        json!({ "type": "doc", "content": blocks })
    }
    fn sync(a: &Page, b: &Page) {
        b.apply(&a.diff(&b.state_vector()).unwrap()).unwrap();
        a.apply(&b.diff(&a.state_vector()).unwrap()).unwrap();
    }

    #[test]
    fn a_page_comes_back_as_it_was_written() {
        let page = Page::new();
        let v = doc(vec![
            json!({ "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "Größe 🌊" }] }),
            json!({ "type": "bullet_list", "attrs": { "tight": true }, "content": [
                { "type": "list_item", "attrs": { "checked": false }, "content": [
                    { "type": "paragraph", "content": [
                        { "type": "text", "text": "see " },
                        { "type": "ref", "attrs": { "n": 142 } },
                        { "type": "text", "text": " now", "marks": [{ "type": "strong", "attrs": {} }] },
                    ] }] }] }),
            json!({ "type": "horizontal_rule" }),
            json!({ "type": "paragraph" }),
        ]);
        page.set(&v);
        assert_eq!(page.json(), v);
        assert!(!page.take().unwrap().is_empty());
        page.set(&v);
        assert!(page.take().unwrap().is_empty(), "the same page again changes nothing");
    }

    #[test]
    fn two_people_in_one_line() {
        let (a, b) = (Page::new(), Page::new());
        a.set(&doc(vec![p("one three"), p("end")]));
        sync(&a, &b);
        a.set(&doc(vec![p("one two three"), p("end")]));
        b.set(&doc(vec![p("one three four"), p("the end")]));
        sync(&a, &b);
        assert_eq!(a.json(), doc(vec![p("one two three four"), p("the end")]));
        assert_eq!(a.json(), b.json());
    }

    #[test]
    fn marks_come_and_go() {
        let page = Page::new();
        let bold = json!({ "type": "paragraph", "content": [
            { "type": "text", "text": "a " },
            { "type": "text", "text": "b", "marks": [{ "type": "strong", "attrs": {} }] },
        ] });
        page.set(&doc(vec![bold.clone()]));
        page.set(&doc(vec![p("a b")]));
        assert_eq!(page.json(), doc(vec![p("a b")]));
        page.set(&doc(vec![bold.clone()]));
        assert_eq!(page.json(), doc(vec![bold]));
    }

    #[test]
    fn linked_marks_are_named_as_in_the_browser() {
        // Computed with y-prosemirror's `hashOfJSON`.
        assert_eq!(hash(&json!({ "type": "linked", "attrs": { "ref": 181 } })), include_str!("linked-181.txt").trim());
        assert_eq!(mark_name("linked--AbCdEfGh"), "linked");
        assert_eq!(mark_name("strong"), "strong");
    }

    #[test]
    fn undo_leaves_what_others_wrote() {
        let (mut a, b) = (Page::new(), Page::new());
        a.set(&doc(vec![p("mine")]));
        a.stop_capturing();
        sync(&a, &b);
        a.set(&doc(vec![p("mine too")]));
        b.set(&doc(vec![p("mine"), p("theirs")]));
        sync(&a, &b);
        assert!(a.undo());
        assert_eq!(a.json(), doc(vec![p("mine"), p("theirs")]));
        assert!(a.redo());
        assert_eq!(a.json(), doc(vec![p("mine too"), p("theirs")]));
    }

    #[test]
    fn a_cursor_stays_with_its_letter() {
        let (a, b) = (Page::new(), Page::new());
        a.set(&doc(vec![p("first"), p("hello world"), json!({ "type": "paragraph" })]));
        sync(&a, &b);
        let c = a.cursor(&[1], 6).unwrap();
        b.set(&doc(vec![p("first"), p("oh, hello world"), json!({ "type": "paragraph" })]));
        sync(&a, &b);
        assert_eq!(b.locate(&c), Some((vec![1], 10)));
        assert_eq!(b.locate(&a.cursor(&[2], 0).unwrap()), Some((vec![2], 0)));
        assert_eq!(a.locate("nonsense"), None);
    }
}
