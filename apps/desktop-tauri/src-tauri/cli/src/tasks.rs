use crate::{
    args::Args,
    environment::grant,
    output::{self, Document},
    Context,
};
use asoul_cut_core::{cli_tasks as cards, error::Result};
use serde_json::{json, Value};
use std::path::Path;
fn safe_card(mut card: Value) -> Value {
    card["alive"] = json!(cards::card_alive(&card));
    card
}
pub async fn run(a: &Args, c: &Context) -> Result<Document> {
    if a.sub == "list" {
        let data = cards::cli_task_list(
            a.value("status").map(str::to_owned),
            a.number("page")?,
            a.number("limit")?,
            &c.env.paths,
        )?;
        let mut value = serde_json::to_value(&data)?;
        let items: Vec<Value> = data
            .items
            .iter()
            .filter_map(|s| serde_json::from_str(s).ok())
            .map(safe_card)
            .collect();
        let human = if items.is_empty() {
            "暂无命令行任务记录。".into()
        } else {
            format!(
                "{}\n共 {} 条 · 第 {} 页",
                items
                    .iter()
                    .map(|v| format!(
                        "{} · {}{} · {}{}",
                        v["id"].as_str().unwrap_or("?"),
                        v["status"].as_str().unwrap_or("?"),
                        if v["status"] == "running" && v["alive"] == false {
                            "（已中断）"
                        } else {
                            ""
                        },
                        v["title"].as_str().unwrap_or(""),
                        v["result"]["outputPath"]
                            .as_str()
                            .map(|s| format!(" → {s}"))
                            .unwrap_or_default()
                    ))
                    .collect::<Vec<_>>()
                    .join("\n"),
                value["total"],
                value["page"]
            )
        };
        value["items"] = json!(items);
        return Ok(Document::success(value, human));
    }
    // Snapshot IDs before deletion: deleting while paging would skip shifted records.
    let mut ids = a.positional.clone();
    if a.sub == "clean" {
        for page in 1.. {
            let data = cards::cli_task_list(None, Some(page), Some(500), &c.env.paths)?;
            let empty = data.items.is_empty();
            ids.extend(
                data.items
                    .iter()
                    .filter_map(|s| serde_json::from_str::<Value>(s).ok())
                    .filter_map(|v| v["id"].as_str().map(str::to_owned)),
            );
            if empty {
                break;
            }
        }
    }
    let mut results = Vec::new();
    let mut code = 0;
    let mut skipped = 0;
    let total = ids.len();
    for id in ids {
        if c.job.check().is_err() {
            code = 130;
            break;
        }
        let outcome = async {
            if a.flag("include-output") {
                let card: Value =
                    serde_json::from_str(&cards::cli_task_read(id.clone(), &c.env.paths)?)?;
                if let Some(path) = card["result"]["outputPath"].as_str() {
                    grant(&c.env.paths, Path::new(path))?;
                }
            }
            cards::cli_task_delete(id.clone(), Some(a.flag("include-output")), &c.env.paths).await
        }
        .await;
        match outcome {
            Ok(detail) => {
                let mut v = serde_json::to_value(detail)?;
                v["id"] = json!(id);
                v["ok"] = json!(true);
                results.push(v);
            }
            Err(e) if a.sub == "clean" && e.code == "TASK_BUSY" => skipped += 1,
            Err(e) => {
                if code == 0 {
                    code = output::exit_code(&e);
                }
                results.push(json!({"id":id,"ok":false,"error":output::error(&e)}));
            }
        }
    }
    if c.job.check().is_err() {
        code = 130;
    }
    let remaining = total - results.len() - skipped;
    let succeeded = results.iter().filter(|v| v["ok"] == true).count();
    let failed = results.len() - succeeded;
    let human = format!(
        "已删除 {succeeded} 张卡片，失败 {failed}，跳过运行中 {skipped}（{}）。\n{}",
        if a.flag("include-output") {
            "含主成品"
        } else {
            "成品保留"
        },
        results
            .iter()
            .filter(|v| v["ok"] == false)
            .map(|v| format!(
                "{}：{}",
                v["id"].as_str().unwrap_or(""),
                v["error"]["message"].as_str().unwrap_or("")
            ))
            .collect::<Vec<_>>()
            .join("\n")
    );
    Ok(Document {
        value: json!({"results":results,"succeeded":succeeded,"failed":failed,"remaining":remaining,"deleted":succeeded,"skippedAlive":skipped,"includeOutput":a.flag("include-output"),"status":if code==130 {"cancelled"} else if code==0 {"success"} else if succeeded>0 {"partial"} else {"failed"}}),
        human,
        code,
    })
}
