//! Optional exact-response cache for repeated local inference requests.
//!
//! This is deliberately conservative: it caches only successful POSTs, never
//! when Privacy Guard is active, respects `Cache-Control: no-store/no-cache`
//! and `X-Exo-Cache: bypass`, and stores opaque response bytes under a
//! SHA-256 key. It is not a semantic cache and does not claim to extend an
//! upstream provider's own prompt cache.

use crate::{config::ProxyConfig, proxy::AppState};
use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, HeaderValue, StatusCode, Uri},
    response::Response,
    Json,
};
use bytes::Bytes;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;

pub const MAX_CACHED_BODY: usize = 8 * 1024 * 1024;
const META_LIMIT: u64 = 32 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Meta {
    version: u8,
    status: u16,
    content_type: String,
    created: u64,
    expires: u64,
    bytes: u64,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn cache_dir(cfg: &ProxyConfig) -> PathBuf {
    let configured = cfg.external_cache_dir.trim();
    if configured.is_empty() {
        crate::config::data_dir().join("external-cache")
    } else {
        let path = PathBuf::from(configured);
        if path.is_absolute() {
            path
        } else {
            crate::config::data_dir().join(path)
        }
    }
}

fn ttl(cfg: &ProxyConfig) -> u64 {
    cfg.external_cache_ttl_seconds.clamp(30, 7 * 24 * 3600)
}

fn max_entries(cfg: &ProxyConfig) -> usize {
    cfg.external_cache_max_entries.clamp(1, 5000)
}

fn request_bypasses(headers: &HeaderMap) -> bool {
    if headers
        .get("x-exo-cache")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("bypass"))
    {
        return true;
    }
    headers
        .get(header::CACHE_CONTROL)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            let v = v.to_ascii_lowercase();
            v.contains("no-store") || v.contains("no-cache")
        })
}

fn body_model(body: &[u8]) -> String {
    serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|v| v.get("model").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_default()
}

/// Build a stable, secret-free cache key. Provider credentials are included
/// only as one-way hash input through the serialized provider shape; no key
/// material is ever written to the cache directory.
pub fn cache_key(
    state: &AppState,
    cfg: &ProxyConfig,
    explicit_pid: Option<&str>,
    subpath: &str,
    uri: &Uri,
    headers: &HeaderMap,
    body: &[u8],
) -> Option<String> {
    if !cfg.external_cache_enabled || cfg.privacy_filter_enabled || request_bypasses(headers) {
        return None;
    }
    let model = body_model(body);
    let routed = crate::plugins::route_silent(state, cfg, &model, subpath)
        .map(|decision| decision.provider);
    let pid = routed
        .as_deref()
        .or(explicit_pid)
        .unwrap_or(cfg.default_provider.as_str());
    let provider_entry = cfg.providers.get(pid);
    let provider_sig = provider_entry
        .and_then(|entry| serde_json::to_vec(entry).ok())
        .unwrap_or_default();
    let session_sig = provider_entry
        .and_then(|entry| cfg.sessions.slots(pid, entry))
        .map(|slots| slots.join(","))
        .unwrap_or_default();
    let mut selected_headers = Vec::new();
    for name in [
        "content-type",
        "accept",
        "accept-encoding",
        "anthropic-version",
        "anthropic-beta",
        "openai-beta",
        "user-agent",
    ] {
        if let Some(value) = headers.get(name).and_then(|v| v.to_str().ok()) {
            selected_headers.push((name, value.to_owned()));
        }
    }
    let mut input = Vec::new();
    input.extend_from_slice(b"exo-external-cache-v1\0");
    input.extend_from_slice(pid.as_bytes());
    input.push(0);
    input.extend_from_slice(subpath.as_bytes());
    input.push(0);
    input.extend_from_slice(uri.query().unwrap_or("").as_bytes());
    input.push(0);
    input.extend_from_slice(&provider_sig);
    input.push(0);
    input.extend_from_slice(session_sig.as_bytes());
    input.push(0);
    for (name, value) in selected_headers {
        input.extend_from_slice(name.as_bytes());
        input.push(b'=');
        input.extend_from_slice(value.as_bytes());
        input.push(0);
    }
    input.extend_from_slice(body);
    Some(crate::updater::sha256_hex(&input))
}

fn valid_key(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit())
}

fn meta_path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("{key}.meta.json"))
}
fn body_path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("{key}.body"))
}

fn read_meta(dir: &Path, key: &str) -> Option<Meta> {
    if !valid_key(key) {
        return None;
    }
    let raw = fs::read(meta_path(dir, key)).ok()?;
    if raw.len() as u64 > META_LIMIT {
        return None;
    }
    serde_json::from_slice(&raw).ok()
}

fn expired(meta: &Meta) -> bool {
    meta.expires <= now_secs()
}

fn remove_entry(dir: &Path, key: &str) {
    let _ = fs::remove_file(meta_path(dir, key));
    let _ = fs::remove_file(body_path(dir, key));
}

pub fn lookup(state: &AppState, cfg: &ProxyConfig, key: &str) -> Option<Response> {
    if !cfg.external_cache_enabled || !valid_key(key) {
        return None;
    }
    let dir = cache_dir(cfg);
    let Some(meta) = read_meta(&dir, key) else {
        state.external_cache_misses.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        return None;
    };
    if expired(&meta) || meta.version != 1 {
        remove_entry(&dir, key);
        state.external_cache_misses.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        return None;
    }
    let Ok(bytes) = fs::read(body_path(&dir, key)) else {
        state.external_cache_misses.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        return None;
    };
    if bytes.len() as u64 != meta.bytes || bytes.len() > MAX_CACHED_BODY {
        remove_entry(&dir, key);
        state.external_cache_misses.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        return None;
    }
    state.external_cache_hits.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut builder = Response::builder().status(StatusCode::from_u16(meta.status).ok()?);
    if let Ok(value) = HeaderValue::from_str(&meta.content_type) {
        builder = builder.header(header::CONTENT_TYPE, value);
    }
    builder
        .header("x-exo-cache", "HIT")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(bytes))
        .ok()
}

fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.create(true).truncate(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

fn prune(dir: &Path, keep: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut live = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(key) = name.strip_suffix(".meta.json") else {
            continue;
        };
        if !valid_key(key) {
            continue;
        }
        let Some(meta) = read_meta(dir, key) else {
            continue;
        };
        if expired(&meta) {
            remove_entry(dir, key);
        } else {
            live.push((meta.created, key.to_owned()));
        }
    }
    live.sort_unstable();
    while live.len() > keep {
        let (_, key) = live.remove(0);
        remove_entry(dir, &key);
    }
}

fn store_entry(
    dir: &Path,
    key: &str,
    status: u16,
    content_type: &str,
    bytes: &[u8],
    ttl_secs: u64,
    max: usize,
) -> Result<(), String> {
    if !valid_key(key) || bytes.is_empty() || bytes.len() > MAX_CACHED_BODY {
        return Err("response is not cacheable".into());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let created = now_secs();
    let meta = Meta {
        version: 1,
        status,
        content_type: content_type.to_owned(),
        created,
        expires: created.saturating_add(ttl_secs),
        bytes: bytes.len() as u64,
    };
    let tag = uuid::Uuid::new_v4();
    let tmp_body = dir.join(format!(".exo-cache-{tag}.body.tmp"));
    let tmp_meta = dir.join(format!(".exo-cache-{tag}.meta.tmp"));
    write_private(&tmp_body, bytes).map_err(|e| e.to_string())?;
    let meta_bytes = serde_json::to_vec(&meta).map_err(|e| e.to_string())?;
    if let Err(message) = write_private(&tmp_meta, &meta_bytes) {
        let _ = fs::remove_file(&tmp_body);
        return Err(message.to_string());
    }
    if let Err(e) = fs::rename(&tmp_body, body_path(dir, key)) {
        let _ = fs::remove_file(&tmp_body);
        let _ = fs::remove_file(&tmp_meta);
        return Err(e.to_string());
    }
    if let Err(e) = fs::rename(&tmp_meta, meta_path(dir, key)) {
        let _ = fs::remove_file(&tmp_meta);
        let _ = fs::remove_file(body_path(dir, key));
        return Err(e.to_string());
    }
    prune(dir, max);
    Ok(())
}

/// Tee a successful response through the cache. Streaming clients keep
/// receiving chunks as they arrive; the response is only written after a
/// complete, within-limit stream. The cache stores the exact bytes, including
/// SSE framing, so a hit can be replayed to the same client protocol.
pub async fn capture(state: Arc<AppState>, key: String, response: Response) -> Response {
    let cfg = state.config_snapshot();
    if !cfg.external_cache_enabled || response.status() != StatusCode::OK {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let content_type = parts
        .headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_owned();
    parts.headers.insert("x-exo-cache", HeaderValue::from_static("MISS"));
    let dir = cache_dir(&cfg);
    let ttl_secs = ttl(&cfg);
    let max = max_entries(&cfg);
    let state_for_task = state.clone();
    let stream = body.into_data_stream();
    let (tx, rx) = mpsc::channel::<Result<Bytes, axum::Error>>(32);
    tokio::spawn(async move {
        let mut stream = stream;
        let mut captured = Vec::new();
        let mut keep = true;
        while let Some(chunk) = stream.next().await {
            match chunk {
                Ok(bytes) => {
                    if keep {
                        if captured.len().saturating_add(bytes.len()) <= MAX_CACHED_BODY {
                            captured.extend_from_slice(&bytes);
                        } else {
                            keep = false;
                            captured.clear();
                        }
                    }
                    if tx.send(Ok(bytes)).await.is_err() {
                        return;
                    }
                }
                Err(error) => {
                    let _ = tx.send(Err(error)).await;
                    return;
                }
            }
        }
        if keep && !captured.is_empty() {
            match store_entry(&dir, &key, 200, &content_type, &captured, ttl_secs, max) {
                Ok(()) => {
                    state_for_task
                        .external_cache_writes
                        .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                }
                Err(message) => crate::config::trace_line(&format!(
                    "CACHE_STORE_SKIP  | key={} | {}",
                    &key[..12.min(key.len())],
                    message
                )),
            }
        }
    });
    Response::from_parts(parts, Body::from_stream(ReceiverStream::new(rx)))
}

pub async fn api_status(State(state): State<Arc<AppState>>) -> Json<Value> {
    let cfg = state.config_snapshot();
    let dir = cache_dir(&cfg);
    let mut entries = 0usize;
    let mut bytes = 0u64;
    if let Ok(items) = fs::read_dir(&dir) {
        for entry in items.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(key) = name.strip_suffix(".meta.json") else {
                continue;
            };
            if !valid_key(key) {
                continue;
            }
            if let Some(meta) = read_meta(&dir, key) {
                if !expired(&meta) {
                    entries += 1;
                    bytes = bytes.saturating_add(meta.bytes);
                }
            }
        }
    }
    Json(json!({
        "ok": true,
        "enabled": cfg.external_cache_enabled,
        "directory": dir,
        "entries": entries,
        "bytes": bytes,
        "ttl_seconds": ttl(&cfg),
        "max_entries": max_entries(&cfg),
        "hits": state.external_cache_hits.load(std::sync::atomic::Ordering::Relaxed),
        "misses": state.external_cache_misses.load(std::sync::atomic::Ordering::Relaxed),
        "writes": state.external_cache_writes.load(std::sync::atomic::Ordering::Relaxed),
    }))
}

pub async fn api_clear(State(state): State<Arc<AppState>>) -> Json<Value> {
    let cfg = state.config_snapshot();
    let dir = cache_dir(&cfg);
    let mut removed = 0usize;
    if let Ok(items) = fs::read_dir(&dir) {
        for entry in items.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let generated = name.ends_with(".meta.json")
                || name.ends_with(".body")
                || name.starts_with(".exo-cache-");
            if generated
                && entry.file_type().map(|kind| kind.is_file()).unwrap_or(false)
                && fs::remove_file(entry.path()).is_ok()
            {
                removed += 1;
            }
        }
    }
    Json(json!({"ok":true,"removed":removed,"directory":dir}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_entries_round_trip_and_expire() {
        let dir = std::env::temp_dir().join(format!("exo-cache-test-{}", uuid::Uuid::new_v4()));
        let key = "a".repeat(64);
        store_entry(&dir, &key, 200, "application/json", br#"{"ok":true}"#, 600, 3).unwrap();
        let meta = read_meta(&dir, &key).unwrap();
        assert_eq!(meta.status, 200);
        assert_eq!(fs::read(body_path(&dir, &key)).unwrap(), br#"{"ok":true}"#);
        let mut expired_meta = meta;
        expired_meta.expires = 0;
        fs::write(meta_path(&dir, &key), serde_json::to_vec(&expired_meta).unwrap()).unwrap();
        prune(&dir, 3);
        assert!(read_meta(&dir, &key).is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cache_limit_keeps_newest_entries() {
        let dir = std::env::temp_dir().join(format!("exo-cache-limit-{}", uuid::Uuid::new_v4()));
        for i in 0..4u8 {
            let key = format!("{:064x}", i + 1);
            store_entry(&dir, &key, 200, "application/json", &[i], 600, 2).unwrap();
        }
        prune(&dir, 2);
        let metas = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".meta.json"))
            .count();
        assert_eq!(metas, 2);
        let _ = fs::remove_dir_all(&dir);
    }
}
