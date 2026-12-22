//! The other end is `YNative` in `engine/src/main/kotlin/com/aiyu/tasker/engine/live/YDoc.kt`.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Mutex;

use jni::JNIEnv;
use jni::objects::{JByteArray, JClass, JIntArray, JString};
use jni::sys::{jboolean, jbyteArray, jint, jlong, jstring};

use crate::{Error, Page};

type Handle = Mutex<Page>;

/// A panic must not cross into the virtual machine; there it becomes an exception.
fn guard<'a, T>(env: &mut JNIEnv<'a>, or: T, f: impl FnOnce(&mut JNIEnv<'a>) -> Result<T, Error>) -> T {
    let error = match catch_unwind(AssertUnwindSafe(|| f(env))) {
        Ok(Ok(v)) => return v,
        Ok(Err(e)) => e.to_string(),
        Err(p) => p.downcast_ref::<String>().cloned().unwrap_or_else(|| "The page could not be changed".into()),
    };
    let _ = env.throw_new("java/lang/IllegalStateException", error);
    or
}

fn page<'a>(h: jlong) -> std::sync::MutexGuard<'a, Page> {
    // SAFETY: `h` comes from `create`, and the Kotlin side does not use it after `free`.
    let m = unsafe { &*(h as *const Handle) };
    m.lock().unwrap_or_else(|e| e.into_inner())
}

macro_rules! native {
    ($name:ident($env:ident $(, $arg:ident: $ty:ty)*) -> $ret:ty = $or:expr, $body:block) => {
        #[unsafe(no_mangle)]
        pub extern "system" fn $name<'a>(mut env: JNIEnv<'a>, _: JClass<'a> $(, $arg: $ty)*) -> $ret {
            guard(&mut env, $or, |$env| $body)
        }
    };
}

native!(Java_com_aiyu_tasker_engine_live_YNative_create(_env) -> jlong = 0, {
    Ok(Box::into_raw(Box::new(Mutex::new(Page::new()))) as jlong)
});

native!(Java_com_aiyu_tasker_engine_live_YNative_free(_env, h: jlong) -> () = (), {
    // SAFETY: called once per handle.
    drop(unsafe { Box::from_raw(h as *mut Handle) });
    Ok(())
});

native!(Java_com_aiyu_tasker_engine_live_YNative_apply(env, h: jlong, update: JByteArray<'a>) -> () = (), {
    let bytes = env.convert_byte_array(&update)?;
    page(h).apply(&bytes)
});

native!(Java_com_aiyu_tasker_engine_live_YNative_stateVector(env, h: jlong) -> jbyteArray = std::ptr::null_mut(), {
    Ok(env.byte_array_from_slice(&page(h).state_vector())?.into_raw())
});

native!(Java_com_aiyu_tasker_engine_live_YNative_diff(env, h: jlong, sv: JByteArray<'a>) -> jbyteArray = std::ptr::null_mut(), {
    let sv = env.convert_byte_array(&sv)?;
    let out = page(h).diff(&sv)?;
    Ok(env.byte_array_from_slice(&out)?.into_raw())
});

native!(Java_com_aiyu_tasker_engine_live_YNative_take(env, h: jlong) -> jbyteArray = std::ptr::null_mut(), {
    let out = page(h).take()?;
    Ok(env.byte_array_from_slice(&out)?.into_raw())
});

native!(Java_com_aiyu_tasker_engine_live_YNative_json(env, h: jlong) -> jstring = std::ptr::null_mut(), {
    let out = page(h).json().to_string();
    Ok(env.new_string(out)?.into_raw())
});

native!(Java_com_aiyu_tasker_engine_live_YNative_set(env, h: jlong, json: JString<'a>) -> () = (), {
    let json: String = env.get_string(&json)?.into();
    page(h).set(&serde_json::from_str(&json)?);
    Ok(())
});

native!(Java_com_aiyu_tasker_engine_live_YNative_undo(_env, h: jlong, redo: jboolean) -> jboolean = 0, {
    let mut p = page(h);
    Ok((if redo != 0 { p.redo() } else { p.undo() }) as jboolean)
});

native!(Java_com_aiyu_tasker_engine_live_YNative_stopCapturing(_env, h: jlong) -> () = (), {
    page(h).stop_capturing();
    Ok(())
});

native!(Java_com_aiyu_tasker_engine_live_YNative_cursor(env, h: jlong, path: JIntArray<'a>, offset: jint) -> jstring = std::ptr::null_mut(), {
    let mut buf = vec![0; env.get_array_length(&path)? as usize];
    env.get_int_array_region(&path, 0, &mut buf)?;
    let path: Vec<u32> = buf.into_iter().map(|i| i as u32).collect();
    let at = page(h).cursor(&path, offset as u32);
    Ok(match at {
        Some(s) => env.new_string(s)?.into_raw(),
        None => std::ptr::null_mut(),
    })
});

native!(Java_com_aiyu_tasker_engine_live_YNative_locate(env, h: jlong, cursor: JString<'a>) -> jni::sys::jintArray = std::ptr::null_mut(), {
    let cursor: String = env.get_string(&cursor)?.into();
    let at = page(h).locate(&cursor);
    let Some((path, offset)) = at else { return Ok(std::ptr::null_mut()) };
    // The path, and the offset behind it.
    let all: Vec<jint> = path.into_iter().chain([offset]).map(|i| i as jint).collect();
    let out = env.new_int_array(all.len() as jint)?;
    env.set_int_array_region(&out, 0, &all)?;
    Ok(out.into_raw())
});
