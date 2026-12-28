//! What the Shared tools page asks for. Only the dashboard on this computer gets in.

use super::servers::Server;
use super::{is_installed, servers, skills, texts, Store, APPS};
use crate::app_settings::{self, last_change, look, undo_last, SHARED};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Debug, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum Action {
    SaveServer { old: Option<String>, server: Server },
    ToggleServer { name: String, app: String, on: bool },
    DeleteServer { name: String },
    ImportServers,
    SaveInstructions { id: Option<String>, name: String, text: String },
    ToggleInstructions { id: String, app: String, on: bool },
    DeleteInstructions { id: String },
    CopyInstructions { app: String },
    SetSkills { names: Vec<String>, app: String, on: bool },
    DeleteSkill { name: String },
    Undo,
}

pub fn act(action: Action) -> Result<String, String> {
    let shared = |plan: &dyn Fn(&mut app_settings::Draft) -> Result<String, String>| {
        app_settings::change(SHARED, plan)
    };
    match action {
        Action::SaveServer { old, server } => shared(&|d| servers::save(d, old.as_deref(), &server)),
        Action::ToggleServer { name, app, on } => shared(&|d| servers::toggle(d, &name, &app, on)),
        Action::DeleteServer { name } => shared(&|d| servers::delete(d, &name)),
        Action::ImportServers => shared(&servers::import),
        Action::SaveInstructions { id, name, text } => {
            shared(&|d| texts::save(d, id.as_deref(), &name, &text))
        }
        Action::ToggleInstructions { id, app, on } => shared(&|d| texts::toggle(d, &id, &app, on)),
        Action::DeleteInstructions { id } => shared(&|d| texts::delete(d, &id)),
        Action::CopyInstructions { app } => shared(&|d| texts::copy(d, &app)),
        Action::SetSkills { names, app, on } => skills::set(&names, &app, on),
        Action::DeleteSkill { name } => skills::delete(&name),
        Action::Undo => undo_last(SHARED),
    }
}

pub fn overview() -> Result<Value, String> {
    let undo = last_change(SHARED)?;
    look(|draft| {
        let store = Store::load(draft)?;
        let apps = APPS.iter().map(|(id, name)| {
            json!({ "id": id, "name": name, "installed": is_installed(id),
                "file": texts::file(id).to_string_lossy() })
        });
        Ok(json!({
            "ok": true,
            "apps": apps.collect::<Vec<_>>(),
            "servers": servers::list(draft, &store),
            "instructions": texts::list(draft, &store),
            "undo": undo.map(|(time, what)| json!({ "time": time, "what": what })),
        }))
    })
}

async fn answer(work: impl FnOnce() -> Result<Value, String> + Send + 'static) -> Response {
    let done = tokio::task::spawn_blocking(work).await;
    match done.unwrap_or_else(|_| Err("Something went wrong in Exo.".to_string())) {
        Ok(value) => Json(value).into_response(),
        Err(message) => {
            let body = json!({ "ok": false, "message": message });
            (StatusCode::BAD_REQUEST, Json(body)).into_response()
        }
    }
}

pub async fn list() -> Response {
    answer(overview).await
}

pub async fn list_skills() -> Response {
    answer(skills::list).await
}

pub async fn change(Json(action): Json<Action>) -> Response {
    answer(move || act(action).map(|message| json!({ "ok": true, "message": message }))).await
}
