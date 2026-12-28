use super::index::{refresh, search, Page, Query};
use super::{api, readers, resume, sources, Chat, Kind};
use crate::app_settings::tests::{fresh_profile, isolated_at};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

fn run(name: &str, body: fn()) {
    isolated_at(&format!("chats::tests::{name}"), body);
}

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn lines(values: &[Value]) -> String {
    values.iter().map(|v| format!("{v}\n")).collect()
}

fn claude_path(home: &Path, id: &str) -> PathBuf {
    home.join(".claude").join("projects").join("D--work").join(format!("{id}.jsonl"))
}

fn said(role: &str, time: &str, text: &str) -> Value {
    json!({ "type": role, "timestamp": time, "cwd": "D:\\work",
        "message": { "role": role, "content": text } })
}

fn claude_chat(home: &Path, id: &str, day: u32, texts: &[&str]) {
    let all: Vec<Value> = texts
        .iter()
        .enumerate()
        .map(|(i, text)| {
            said(["user", "assistant"][i % 2], &format!("2026-12-{day:02}T10:00:{i:02}Z"), text)
        })
        .collect();
    write(&claude_path(home, id), &lines(&all));
}

fn find(text: &str) -> Page {
    refresh(|_, _| {}).unwrap();
    search(&Query { text: text.to_string(), ..Query::default() }).unwrap()
}

fn titles(page: &Page) -> Vec<String> {
    page.chats.iter().map(|c| c.title.clone().unwrap_or_default()).collect()
}

fn only(chats: Option<Vec<Chat>>) -> Chat {
    let mut chats = chats.unwrap();
    assert_eq!(chats.len(), 1);
    chats.remove(0)
}

fn shape(chat: &Chat) -> Vec<(Kind, &str)> {
    chat.messages.iter().map(|m| (m.kind, m.text.as_str())).collect()
}

#[test]
fn claude_chats_are_read() {
    run("claude_chats_are_read", || {
        let home = fresh_profile();
        let part = |kind: &str, extra: Value| {
            let mut line = said(kind, "2026-12-01T10:00:00Z", "");
            line["message"]["content"] = extra;
            line
        };
        let mut helper = said("user", "2026-12-01T10:00:00Z", "helper text");
        helper["isSidechain"] = true.into();
        let mut meta = said("user", "2026-12-01T10:00:00Z", "added by the app");
        meta["isMeta"] = true.into();
        let path = claude_path(&home, "abc");
        write(
            &path,
            &(lines(&[
                meta,
                said("user", "2026-12-01T10:00:00Z", "<command-name>/clear</command-name>"),
                said("user", "2026-12-01T10:00:01Z", "Fix the\n  login page"),
                part("assistant", json!([
                    { "type": "thinking", "thinking": "hmm" },
                    { "type": "text", "text": "On it" },
                    { "type": "tool_use", "name": "Bash", "input": { "command": "ls" } },
                ])),
                part("user", json!([{ "type": "tool_result", "content": [
                    { "type": "text", "text": "a.txt" }, { "type": "image" } ] }])),
                helper,
                json!({ "type": "ai-title", "aiTitle": "Suggested" }),
            ]) + "{\"type\":\"user\",\"mess"),
        );
        let chat = only(readers::claude(&path));
        assert_eq!((chat.id.as_str(), chat.title.as_deref()), ("abc", Some("Fix the login page")));
        assert_eq!(chat.folder.as_deref(), Some("D:\\work"));
        assert_eq!(chat.active - chat.started, 1);
        assert_eq!(
            shape(&chat),
            [
                (Kind::Note, "added by the app"),
                (Kind::Note, "<command-name>/clear</command-name>"),
                (Kind::User, "Fix the\n  login page"),
                (Kind::Thinking, "hmm"),
                (Kind::Assistant, "On it"),
                (Kind::Tool, "{\"command\":\"ls\"}"),
                (Kind::Result, "a.txt\n[Image]"),
            ]
        );
        assert_eq!(chat.messages[5].tool.as_deref(), Some("Bash"));

        // A name the user gave wins, and a moved project is followed.
        let more = lines(&[
            json!({ "type": "custom-title", "customTitle": "Login" }),
            json!({ "type": "relocated", "relocatedCwd": "D:\\new" }),
        ]);
        write(&path, &(lines(&[said("user", "2026-12-01T10:00:00Z", "Hi")]) + &more));
        let chat = only(readers::claude(&path));
        assert_eq!((chat.title.as_deref(), chat.folder.as_deref()), (Some("Login"), Some("D:\\new")));
    });
}

#[test]
fn codex_chats_are_read() {
    run("codex_chats_are_read", || {
        let home = fresh_profile();
        let dir = home.join(".codex");
        let item = |payload: Value| {
            json!({ "timestamp": "2026-12-01T10:00:05Z", "type": "response_item", "payload": payload })
        };
        let head = |id: &str, source: Value| {
            json!({ "type": "session_meta", "payload": { "id": id, "cwd": "D:\\work",
                "timestamp": "2026-12-01T10:00:00Z", "source": source } })
        };
        let ask = |parts: &[&str]| {
            let parts: Vec<Value> =
                parts.iter().map(|t| json!({ "type": "input_text", "text": t })).collect();
            item(json!({ "type": "message", "role": "user", "content": parts }))
        };
        let path = dir.join("sessions").join("2026").join("a.jsonl");
        write(&path, &lines(&[
            head("one", json!("vscode")),
            head("the-chat-it-was-split-from", json!("vscode")),
            item(json!({ "type": "message", "role": "developer", "content": "rules" })),
            ask(&["<environment_context>x", "# Context from my IDE setup:\nfiles\n## My request for Codex:\nAdd tests"]),
            item(json!({ "type": "reasoning", "summary": [{ "type": "summary_text", "text": "plan" }] })),
            item(json!({ "type": "custom_tool_call", "name": "exec", "input": "ls" })),
            item(json!({ "type": "custom_tool_call_output", "output": [{ "type": "input_text", "text": "ok" }] })),
            item(json!({ "type": "message", "role": "assistant", "content": [{ "type": "output_text", "text": "Done" }] })),
        ]));
        let chat = only(readers::codex(&path));
        assert_eq!((chat.id.as_str(), chat.title.as_deref()), ("one", Some("Add tests")));
        assert_eq!(
            shape(&chat),
            [
                (Kind::Note, "rules"),
                (Kind::Note, "<environment_context>x"),
                (Kind::User, "Add tests"),
                (Kind::Thinking, "plan"),
                (Kind::Tool, "ls"),
                (Kind::Result, "ok"),
                (Kind::Assistant, "Done"),
            ]
        );
        // Helpers Codex starts by itself aren't chats of the user's.
        let helper = dir.join("sessions").join("b.jsonl");
        write(&helper, &lines(&[head("two", json!({ "subagent": {} })), ask(&["Do a part"])]));
        assert!(readers::codex(&helper).unwrap().is_empty());

        // Codex's own name for the chat is used, also after it changes.
        assert_eq!(titles(&find("")), ["Add tests"]);
        let names = |n: &str| json!({ "id": "one", "thread_name": n });
        write(&dir.join("session_index.jsonl"), &lines(&[names("Old"), names("New name")]));
        assert_eq!(titles(&find("")), ["New name"]);
    });
}

#[test]
fn gemini_chats_are_read_in_both_formats() {
    run("gemini_chats_are_read_in_both_formats", || {
        let project = fresh_profile().join(".gemini").join("tmp").join("p1");
        write(&project.join(".project_root"), "D:\\work\n");
        let user = |id: &str, text: &str| {
            json!({ "id": id, "type": "user", "timestamp": "2026-12-01T10:00:00Z", "content": [{ "text": text }] })
        };
        let model = json!({ "id": "m", "type": "gemini", "timestamp": "2026-12-01T10:01:00Z", "content": "Hello",
            "thoughts": [{ "subject": "Greet", "description": "politely" }],
            "toolCalls": [{ "name": "ls", "args": { "dir": "." }, "resultDisplay": "a.txt" }] });
        let old = project.join("chats").join("session-1.json");
        write(&old, &json!({ "sessionId": "g1", "startTime": "2026-12-01T09:59:00Z",
            "messages": [user("a", "<session_context>x"), user("b", "Hi there"), model] }).to_string());
        let chat = only(readers::gemini(&old));
        assert_eq!((chat.title.as_deref(), chat.folder.as_deref()), (Some("Hi there"), Some("D:\\work")));
        assert_eq!(
            shape(&chat),
            [
                (Kind::Note, "<session_context>x"),
                (Kind::User, "Hi there"),
                (Kind::Thinking, "Greet\npolitely"),
                (Kind::Assistant, "Hello"),
                (Kind::Tool, "{\"dir\":\".\"}"),
                (Kind::Result, "a.txt"),
            ]
        );
        let new = project.join("chats").join("session-2.jsonl");
        write(&new, &lines(&[
            json!({ "sessionId": "g2" }),
            user("a", "First"),
            user("b", "Taken back"),
            json!({ "$rewindTo": "b" }),
            user("c", "Second"),
            user("a", "First, edited"),
            json!({ "$set": { "summary": "Named" } }),
        ]));
        let chat = only(readers::gemini(&new));
        assert_eq!(chat.title.as_deref(), Some("Named"));
        assert_eq!(shape(&chat), [(Kind::User, "First, edited"), (Kind::User, "Second")]);
    });
}

#[test]
fn pi_and_oh_my_pi_show_the_current_branch() {
    run("pi_and_oh_my_pi_show_the_current_branch", || {
        let home = fresh_profile();
        let entry = |id: &str, parent: Value, message: Value| {
            json!({ "type": "message", "id": id, "parentId": parent, "timestamp": "2026-12-01T10:00:00Z", "message": message })
        };
        let text = |role: &str, t: &str| json!({ "role": role, "content": [{ "type": "text", "text": t }] });
        let path = home.join(".pi").join("agent").join("sessions").join("w").join("s.jsonl");
        write(&path, &lines(&[
            json!({ "type": "session", "id": "p1", "cwd": "D:\\work", "timestamp": "2026-12-01T09:00:00Z" }),
            entry("1", Value::Null, text("user", "Start")),
            entry("2", json!("1"), text("assistant", "Left behind")),
            entry("3", json!("1"), json!({ "role": "assistant", "content": [
                { "type": "toolCall", "name": "read", "arguments": { "path": "a" } }] })),
            entry("4", json!("3"), text("toolResult", "contents")),
            json!({ "type": "session_info", "id": "5", "parentId": "4", "name": "My chat" }),
        ]));
        let chat = only(readers::pi_family(&path));
        assert_eq!((chat.id.as_str(), chat.title.as_deref()), ("p1", Some("My chat")));
        assert_eq!(
            shape(&chat),
            [(Kind::User, "Start"), (Kind::Tool, "{\"path\":\"a\"}"), (Kind::Result, "contents")]
        );
        // Entries that point at each other must not hang Exo.
        write(&path, &lines(&[
            json!({ "type": "session", "id": "p1" }),
            entry("1", json!("2"), text("user", "A")),
            entry("2", json!("1"), text("assistant", "B")),
        ]));
        assert_eq!(shape(&only(readers::pi_family(&path))).len(), 2);
    });
}

#[test]
fn kimi_grok_and_deepseek_chats_are_read() {
    run("kimi_grok_and_deepseek_chats_are_read", || {
        let home = fresh_profile();
        let kimi = home.join(".kimi-code").join("sessions").join("ws").join("k1");
        write(&kimi.join("state.json"),
            &json!({ "title": "Kimi chat", "workDir": "D:\\work", "createdAt": 1_796_000_000_000i64 }).to_string());
        let add = |role: &str, text: &str| json!({ "type": "context.append_message", "time": 1_796_000_100_000i64,
            "message": { "role": role, "content": [{ "type": "text", "text": text }] } });
        let wire = kimi.join("agents").join("main").join("wire.jsonl");
        write(&wire, &lines(&[
            add("user", "One"),
            add("assistant", "Left behind"),
            json!({ "type": "agent.switched", "branch": "b", "base": { "branch": "main", "line": 1 } }),
            add("assistant", "Two"),
        ]));
        let chat = only(readers::kimi(&wire));
        assert_eq!((chat.id.as_str(), chat.title.as_deref()), ("k1", Some("Kimi chat")));
        assert_eq!(shape(&chat), [(Kind::User, "One"), (Kind::Assistant, "Two")]);

        let grok = home.join(".grok").join("sessions").join("w").join("g1");
        write(&grok.join("summary.json"), &json!({ "info": { "id": "g1", "cwd": "D:\\work" },
            "generated_title": "Grok chat", "updated_at": "2026-12-02T10:00:00Z" }).to_string());
        write(&grok.join("chat_history.jsonl"), &lines(&[
            json!({ "type": "system", "content": "rules" }),
            json!({ "type": "user", "content": "Go" }),
            json!({ "type": "assistant", "content": "", "tool_calls": [{ "function": { "name": "ls", "arguments": "{}" } }] }),
            json!({ "type": "tool", "content": "a.txt" }),
        ]));
        let chat = only(readers::grok(&grok.join("chat_history.jsonl")));
        assert_eq!(chat.title.as_deref(), Some("Grok chat"));
        assert!(chat.active > 0);
        assert_eq!(shape(&chat),
            [(Kind::Note, "rules"), (Kind::User, "Go"), (Kind::Tool, "{}"), (Kind::Result, "a.txt")]);

        let dsh = home.join(".dsh").join("sessions").join("w").join("d1").join("session.v4.jsonl");
        let message = |kind: &str, data: Value| json!({ "type": kind, "time": 1_796_000_000_000i64, "data": data });
        let parts = |t: &str| json!([{ "type": "text", "text": t }]);
        let user = message("user/message", json!({ "id": "u", "content": parts("Hello"), "source": { "kind": "user" } }));
        write(&dsh, &lines(&[
            json!({ "type": "session", "id": "d1", "cwd": "D:\\work", "createdAt": 1_796_000_000_000i64 }),
            user.clone(),
            user,
            message("user/message", json!({ "content": parts("reminder"), "source": { "kind": "hook" } })),
            message("assistant/message", json!({ "message": { "id": "a", "content": [
                { "type": "reasoning", "text": "hm" }, { "type": "tool-call", "name": "sh", "arguments": "ls" }] } })),
            message("tool/result", json!({ "message": { "id": "t", "content": parts("out") } })),
        ]));
        assert_eq!(
            shape(&only(readers::deepseek(&dsh))),
            [
                (Kind::User, "Hello"),
                (Kind::Note, "reminder"),
                (Kind::Thinking, "hm"),
                (Kind::Tool, "ls"),
                (Kind::Result, "out"),
            ]
        );
        let apps: Vec<_> = sources().iter().map(|s| s.app).collect();
        assert_eq!(apps, ["deepseek", "kimi", "grok"]);
        assert_eq!(find("").total, 3);
        // A new title is noticed although the chat itself didn't change.
        write(&kimi.join("state.json"), &json!({ "title": "A longer new name" }).to_string());
        assert!(titles(&find("")).contains(&"A longer new name".to_string()));
    });
}

fn opencode_db(home: &Path) -> Connection {
    let path = home.join(".local").join("share").join("opencode").join("opencode.db");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let db = Connection::open(path).unwrap();
    db.execute_batch(
        "CREATE TABLE session (id TEXT, parent_id TEXT, title TEXT, directory TEXT, time_created INT, time_updated INT);
         CREATE TABLE message (id TEXT, session_id TEXT, time_created INT, data TEXT);
         CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INT, data TEXT);
         INSERT INTO session VALUES ('o1', NULL, 'New session - 2026', 'D:\\work', 1796000000000, 1796000001000),
            ('o2', 'o1', 'helper', 'D:\\work', 1796000000000, 1796000001000);
         INSERT INTO message VALUES ('m1', 'o1', 1796000000000, '{\"role\":\"user\"}'),
            ('m2', 'o1', 1796000001000, '{\"role\":\"assistant\"}'), ('m3', 'o2', 1796000001000, '{\"role\":\"user\"}');
         INSERT INTO part VALUES ('p1', 'm1', 'o1', 1, '{\"type\":\"text\",\"text\":\"Sort the list\"}'),
            ('p2', 'm2', 'o1', 2, '{\"type\":\"tool\",\"tool\":\"bash\",\"state\":{\"input\":{\"c\":1},\"output\":\"fine\"}}'),
            ('p3', 'm2', 'o1', 3, '{\"type\":\"text\",\"text\":\"Sorted\"}'),
            ('p4', 'm3', 'o2', 1, '{\"type\":\"text\",\"text\":\"helper work\"}');",
    )
    .unwrap();
    db
}

#[test]
fn opencode_chats_are_read_in_both_formats() {
    run("opencode_chats_are_read_in_both_formats", || {
        let db = opencode_db(&fresh_profile());
        let page = find("");
        assert_eq!(titles(&page), ["Sort the list"]);
        assert_eq!(page.chats[0].messages, 4);
        db.execute_batch(
            "CREATE TABLE session_v2 (id TEXT, title TEXT, directory TEXT, time_created INT, time_updated INT);
             CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, seq INT, time_created INT, data TEXT);
             INSERT INTO session_v2 VALUES ('n1', 'Newer', 'D:\\work', 1797000000000, 1797000000000);
             INSERT INTO session_message VALUES ('a', 'n1', 'user', 1, 1797000000000, '{\"text\":\"Question\"}'),
                ('b', 'n1', 'assistant', 2, 1797000000000, '{\"content\":[{\"type\":\"text\",\"text\":\"Reply\"}]}');",
        )
        .unwrap();
        assert_eq!(titles(&find("")), ["Newer", "Sort the list"]);
        assert_eq!(titles(&find("reply")), ["Newer"]);
        // One chat is deleted in OpenCode, the other stays.
        db.execute_batch("DELETE FROM session WHERE id = 'o1'").unwrap();
        assert_eq!(titles(&find("")), ["Newer"]);
        assert_eq!(find("sorted").total, 0);
    });
}

#[test]
fn mcode_chats_are_read_in_both_formats() {
    run("mcode_chats_are_read_in_both_formats", || {
        let path = fresh_profile().join(".minimax").join("v2").join("sqlite").join("runtime-state.sqlite");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let db = Connection::open(path).unwrap();
        db.execute_batch(
            "CREATE TABLE local_runtime_sessions (session_id TEXT, title TEXT, workspace_dir TEXT,
                created_at_ms INT, updated_at_ms INT, visibility TEXT, archived INT);
             CREATE TABLE local_runtime_messages (session_id TEXT, display_messages_json TEXT);
             INSERT INTO local_runtime_sessions VALUES ('m1', 'One', 'D:\\work', 1796000000000, 1796000000000, 'visible', 0),
                ('m2', 'Two', 'D:\\work', 1796000000000, 1797000000000, 'visible', 0),
                ('m3', 'Hidden', 'D:\\work', 1796000000000, 1797000000000, 'hidden', 0);
             INSERT INTO local_runtime_messages VALUES
                ('m1', '[{\"role\":\"user\",\"msg_content\":\"old kind\"}]'),
                ('m2', '[{\"role\":\"user\",\"msg_content\":\"left over\"}]'),
                ('m3', '[{\"role\":\"user\",\"msg_content\":\"secret\"}]');",
        )
        .unwrap();
        assert_eq!(titles(&find("")), ["Two", "One"]);
        db.execute_batch(
            "CREATE TABLE local_runtime_message_row_migrations (session_id TEXT);
             CREATE TABLE local_runtime_message_rows (id INT, session_id TEXT, role TEXT, data_json TEXT, created_at_ms INT);
             INSERT INTO local_runtime_message_row_migrations VALUES ('m2');
             INSERT INTO local_runtime_message_rows VALUES
                (1, 'm2', 'user', '{\"msg_content\":\"new kind\"}', 1796000000000),
                (2, 'm2', 'assistant', '{\"msg_content\":\"answer\"}', 1796000000000);",
        )
        .unwrap();
        assert_eq!(titles(&find("new kind")), ["Two"]);
        assert_eq!(find("left over").total, 0);
        assert_eq!(titles(&find("old kind")), ["One"]);
    });
}

#[test]
fn search_finds_words_in_messages_titles_and_folders() {
    run("search_finds_words_in_messages_titles_and_folders", || {
        let home = fresh_profile();
        claude_chat(&home, "a", 1, &["Fix the login", "The ÜBER parser is broken"]);
        claude_chat(&home, "b", 2, &["Something else", "100% done_now \"quoted\" OR not"]);
        assert_eq!(titles(&find("")), ["Something else", "Fix the login"]);

        // Any letter case, parts of words, and every word in one message.
        let page = find("über PARS");
        assert_eq!(titles(&page), ["Fix the login"]);
        let hit = &page.chats[0].snippets[0];
        assert_eq!((page.chats[0].hits, hit.message, hit.kind.as_str()), (1, 1, "assistant"));
        assert_eq!(hit.text, "The \u{1}ÜBER\u{2} \u{1}pars\u{2}er is broken");
        assert_eq!(find("login broken").total, 0);

        // Search signs are ordinary letters.
        for text in ["100%", "done_now", "\"quoted\"", "OR not", "quoted\" is"] {
            assert_eq!(find(text).total, i64::from(!text.ends_with("is")), "{text}");
        }
        for text in ["nothing%", "l_gin", "*", "\"", "'; DROP TABLE chats", "NEAR(", "title:x"] {
            assert!(find(text).total <= 1, "{text}");
            assert_eq!(titles(&find("")).len(), 2);
        }
        // Short words only filter; alone they are looked up in the titles.
        assert_eq!(titles(&find("parser is")), ["Fix the login"]);
        assert_eq!(find("parser zz").total, 0);
        assert_eq!(titles(&find("lo")), ["Fix the login"]);
        assert_eq!(find("work").total, 2);
    });
}

#[test]
fn the_list_follows_the_files() {
    run("the_list_follows_the_files", || {
        let home = fresh_profile();
        claude_chat(&home, "a", 1, &["First words"]);
        claude_chat(&home, "b", 2, &["Other chat"]);
        let key = find("first").chats[0].key;

        claude_chat(&home, "a", 3, &["First words", "and a reply"]);
        let page = find("");
        assert_eq!(titles(&page), ["First words", "Other chat"]);
        assert_eq!(page.chats[0].key, key, "an open chat keeps its number");
        assert_eq!((find("reply").total, find("first").chats[0].hits), (1, 1));

        fs::remove_file(claude_path(&home, "a")).unwrap();
        assert_eq!(titles(&find("")), ["Other chat"]);
        assert_eq!(find("reply").total, 0);

        // A broken or older copy is made again.
        let copy = crate::config::data_dir().join("chats.db");
        for broken in [b"not a database".to_vec(), Vec::new()] {
            for end in ["-wal", "-shm"] {
                let _ = fs::remove_file(copy.with_file_name(format!("chats.db{end}")));
            }
            fs::write(&copy, broken).unwrap();
            assert_eq!(titles(&find("")), ["Other chat"]);
        }
    });
}

#[test]
fn the_list_is_paged_and_filtered() {
    run("the_list_is_paged_and_filtered", || {
        let home = fresh_profile();
        for i in 0..45 {
            claude_chat(&home, &format!("c{i}"), 1 + i / 2, &[&format!("Chat {i}")]);
        }
        opencode_db(&home);
        refresh(|_, _| {}).unwrap();
        let ask = |app: &str, page: i64| {
            search(&Query { app: app.to_string(), page, ..Query::default() }).unwrap()
        };
        let first = ask("claude", 0);
        assert_eq!((first.total, first.pages, first.page, first.chats.len()), (45, 2, 1, 40));
        let last = ask("claude", 99);
        assert_eq!((last.page, last.chats.len()), (2, 5));
        assert_eq!(ask("opencode", 1).total, 1);
        assert_eq!(first.apps.iter().map(|a| a.1).sum::<i64>(), 46);
        let folder = Query { folder: "D:\\work".to_string(), ..Query::default() };
        assert_eq!(search(&folder).unwrap().total, 46);
        let folder = Query { folder: "D:\\wor".to_string(), ..Query::default() };
        assert_eq!(search(&folder).unwrap().total, 0);
    });
}

#[test]
fn a_chat_opens_at_its_end_or_at_a_message() {
    run("a_chat_opens_at_its_end_or_at_a_message", || {
        let home = fresh_profile();
        let long = "é".repeat(150_000);
        let mut texts: Vec<String> = (0..99).map(|i| format!("Message {i}")).collect();
        texts.push(long);
        let texts: Vec<&str> = texts.iter().map(String::as_str).collect();
        let all: Vec<Value> =
            texts.iter().map(|t| said("user", "2026-12-01T10:00:00Z", t)).collect();
        write(&claude_path(&home, "a"), &lines(&all));
        let key = find("").chats[0].key;
        let ask = |body: Value| api::read_chat(&serde_json::from_value(body).unwrap());

        let end = ask(json!({ "key": key })).unwrap();
        assert_eq!((end["from"].as_u64(), end["total"].as_u64()), (Some(20), Some(100)));
        let last = &end["messages"][79];
        assert_eq!((last["cut"].as_bool(), last["text"].as_str().unwrap().chars().count()), (Some(true), 100_000));
        let middle = ask(json!({ "key": key, "from": 10, "limit": 2 })).unwrap();
        assert_eq!(middle["messages"][0]["text"], "Message 10");
        assert_eq!(middle["messages"].as_array().unwrap().len(), 2);
        let past = ask(json!({ "key": key, "from": 5000 })).unwrap();
        assert_eq!(past["messages"].as_array().unwrap().len(), 0);

        assert!(ask(json!({ "key": key + 1 })).is_err());
        fs::remove_file(claude_path(&home, "a")).unwrap();
        assert!(ask(json!({ "key": key })).unwrap_err().contains("isn't there any more"));
    });
}

#[test]
fn only_safe_commands_are_offered() {
    let words = |app: &str, id: &str| resume::command(app, id).map(|w| w.join(" "));
    assert_eq!(words("codex", "019f-ab").as_deref(), Some("codex resume 019f-ab"));
    assert_eq!(words("claude", "a_1.b").as_deref(), Some("claude --resume a_1.b"));
    assert_eq!(words("deepseek", "abc"), None);
    for id in ["", "-x", "..", "a b", "a&calc", "a|b", "a%PATH%", "a\"b", "a;b", "a\nb", "é"] {
        assert_eq!(words("claude", id), None, "{id:?}");
    }
}

#[test]
fn a_terminal_only_opens_when_it_can_work() {
    run("a_terminal_only_opens_when_it_can_work", || {
        let home = fresh_profile();
        let check = |folder: Option<&str>| resume::check("claude", "abc", folder);
        assert!(check(None).unwrap_err().contains("folder"));
        assert!(check(Some("relative")).unwrap_err().contains("folder"));
        assert!(check(Some(&home.join("gone").to_string_lossy())).unwrap_err().contains("folder"));
        let folder = home.to_string_lossy().into_owned();
        assert!(check(Some(&folder)).unwrap_err().contains("isn't installed"));
        let bin = home.join("bin");
        write(&bin.join(if cfg!(windows) { "claude.cmd" } else { "claude" }), "");
        std::env::set_var("PATH", &bin);
        assert_eq!(check(Some(&folder)).unwrap().0, ["claude", "--resume", "abc"]);
        // The current folder doesn't count, even when PATH says so.
        std::env::set_current_dir(&bin).unwrap();
        std::env::set_var("PATH", ".");
        assert!(check(Some(&folder)).is_err());
        std::env::set_current_dir(&home).unwrap();
    });
}

#[test]
fn damaged_files_never_stop_the_list() {
    run("damaged_files_never_stop_the_list", || {
        let home = fresh_profile();
        claude_chat(&home, "good", 1, &["Still here"]);
        let junk = ["", "\n\n", "{", "null\n[]\n7\n\"x\"", "{\"type\":\"user\",\"message\":7}", "\u{feff}{}", "\0\0"];
        for (i, text) in junk.iter().enumerate() {
            write(&claude_path(&home, &format!("bad{i}")), text);
            write(&home.join(".codex").join("sessions").join(format!("{i}.jsonl")), text);
            write(&home.join(".codex").join("sessions").join(format!("{i}.zst")), text);
            write(&home.join(".gemini").join("tmp").join("p").join("chats").join(format!("session-{i}.json")), text);
            write(&home.join(".pi").join("agent").join("sessions").join(format!("{i}.jsonl")), text);
            write(&home.join(".kimi-code").join("sessions").join("w").join(format!("{i}")).join("agents").join("main").join("wire.jsonl"), text);
            write(&home.join(".grok").join("sessions").join(format!("{i}")).join("chat_history.jsonl"), text);
            write(&home.join(".dsh").join("sessions").join(format!("{i}")).join("session.v4.jsonl"), text);
        }
        write(&home.join(".local").join("share").join("opencode").join("opencode.db"), "junk");
        assert_eq!(titles(&find("")), ["Still here"]);
    });
}

/// `cargo test real_chats -- --ignored --nocapture`: reads this computer's chats
/// and prints only counts and the time.
#[test]
#[ignore = "reads the real chats on this computer"]
fn real_chats() {
    let start = std::time::Instant::now();
    let mut per_app = std::collections::BTreeMap::<&str, (usize, usize, usize)>::new();
    for source in sources() {
        let chats = (source.read)(&source.path);
        let entry = per_app.entry(source.app).or_default();
        entry.0 += 1;
        entry.1 += chats.as_ref().map_or(0, Vec::len);
        entry.2 += chats.iter().flatten().map(|c| c.messages.len()).sum::<usize>();
    }
    println!("{per_app:?} (files, chats, messages) in {:?}", start.elapsed());
}
