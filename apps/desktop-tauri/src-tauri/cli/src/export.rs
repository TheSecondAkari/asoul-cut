//! Serial CLI command adapter. Kernel owns preparation, locks, heartbeat and export.
use crate::{
    args::{self, Args},
    environment::{absolute, grant},
    output::{self, Document},
    Context,
};
use asoul_cut_core::{
    algorithms::planner::{ExportPlan, Input, Subtitle},
    cli_tasks::{
        self as cards, batch,
        run::{self, Begin, Run},
    },
    error::{NativeError, Result},
    export as kernel,
    files::paths,
    media::tools::FfmpegSource,
    tasks::{
        self,
        spec::{self, PrepareContext, Spec},
    },
};
use serde_json::{json, Value};
use std::sync::Arc;
fn input(plan: ExportPlan) -> Input {
    Input {
        scope: plan.scope,
        output_kind: plan.output_kind,
        selection: plan.selection,
        start_seconds: plan.range.as_ref().map(|r| r.start_seconds),
        end_seconds: plan.range.as_ref().map(|r| r.end_seconds),
        duration_seconds: plan.range.as_ref().map(|r| r.duration_seconds),
        clip_boundaries: None,
        companion_subtitle: plan.companion_subtitle.map(|s| Subtitle {
            id: s.id,
            language: s.language,
            label: s.label,
            source_kind: s.source_kind,
            url: String::new(),
        }),
        companion_danmaku: plan.companion_danmaku,
    }
}
fn resume_command(a: &Args, id: &str, batch: bool) -> String {
    let mut args = vec![
        "export".into(),
        if batch {
            "--resume-batch".into()
        } else {
            "--resume".into()
        },
        id.into(),
    ];
    if let Some(source) = a.value("ffmpeg-source") {
        args.extend(["--ffmpeg-source".into(), source.into()]);
    }
    if a.flag("json-events") {
        args.push("--json-events".into());
    } else if a.flag("json") {
        args.push("--json".into());
    }
    args::invocation(&args)
}
struct Entry {
    id: String,
    spec: Option<Spec>,
    batch_id: Option<String>,
    index: usize,
    existing: bool,
}
async fn one(
    a: &Args,
    c: &Context,
    e: &Entry,
    default_root: &std::path::Path,
    multiple: bool,
) -> Result<Value> {
    c.job.check()?;
    let before: Value = serde_json::from_str(&cards::cli_task_read(e.id.clone(), &c.env.paths)?)?;
    let mut root = default_root.to_owned();
    if let Some(recorded) = before["recipe"]["workspaceRoot"].as_str() {
        root = absolute(recorded)?;
        grant(&c.env.paths, &root.join(&e.id))?;
    }
    if let Some(recorded) = before["recipe"]["outputDirectory"].as_str() {
        grant(&c.env.paths, &absolute(recorded)?)?;
    }
    let out = c.out.clone();
    let warning: run::OnWarning = Arc::new(move |s| out.warning(s));
    let (jobs, id) = (c.jobs.clone(), c.job_id.clone());
    let begin = Run::begin(
        e.id.clone(),
        &paths::display(&root),
        c.env.paths.clone(),
        Arc::new(cards::TaskLocks::default()),
        warning,
        Arc::new(move || jobs.cancel(&id)),
    )?;
    let run = match begin {
        Begin::Completed(card) => {
            return Ok(
                json!({"id":e.id,"taskId":e.id,"batchId":e.batch_id,"ok":true,"skippedCompleted":true,"result":card["result"],"actualRange":card["recipe"]["range"],"tool":null,"warnings":[],"resumeCommand":resume_command(a,&e.id,false)}),
            )
        }
        Begin::Running(run) => Arc::new(run),
    };
    let tool = Arc::new(std::sync::Mutex::new(Value::Null));
    let mut warnings = Vec::new();
    let result = async {
        // Re-read from the owned lifecycle: this is the lock-protected authoritative card.
        let card = run.card();
        let mut restored = if card["recipe"].is_object() {
            let recipe: tasks::Recipe = serde_json::from_value(card["recipe"].clone())?;
            tasks::restore(&c.job,&c.env.paths,&c.http,&c.bili,recipe).await?
        } else {
            let spec = if let Some(spec) = e.spec.clone() {spec} else {serde_json::from_value(card["spec"].clone()).map_err(|_|NativeError::new("INVALID_RECIPE","卡片没有可恢复配方或规格"))?};
            let prepared = spec::prepare(&c.job,&c.env.paths,&c.http,&c.bili,spec,PrepareContext {index:e.index+1,multiple,strict_boundaries:a.flag("strict-boundaries"),subtitle_preference:c.env.subtitle_preference()}).await?;
            for warning in &prepared.warnings {c.out.warning(warning);}
            warnings.extend(prepared.warnings);
            if let Some(mut boundary) = prepared.boundary {
                boundary["taskId"] = json!(e.id);
                boundary["batchId"] = json!(e.batch_id);
                c.out.event("boundary", boundary);
            }
            prepared.input
        };
        if restored.output_directory.is_empty() { restored.output_directory=paths::display(&c.env.output_directory()?); }
        let output_directory=absolute(&restored.output_directory)?;
        if e.existing || e.spec.as_ref().is_some_and(|s|s.out.is_some()) {grant(&c.env.paths,&output_directory)?;}
        c.env.paths.check(&output_directory)?;
        std::fs::create_dir_all(&output_directory)?;
        let cloned = serde_json::from_value(serde_json::to_value(&restored)?)?;
        run.attach(cloned,paths::display(&root))?;
        c.job.check()?;
        c.out.event("taskStart",json!({"taskId":e.id,"batchId":e.batch_id,"outputDirectory":paths::display(&output_directory),"range":restored.plan.range,"durationSeconds":restored.plan.planned_duration_seconds}));
        let (event_run,event_out,jobs,job_id,task_id,batch_id) = (run.clone(),c.out.clone(),c.jobs.clone(),c.job_id.clone(),e.id.clone(),e.batch_id.clone());
        let event_tool = tool.clone();
        kernel::run(&c.job,&c.env.paths,&c.http,&c.bili,c.env.tools.clone(),kernel::Request {
            task_id:e.id.clone(),input:input(restored.plan),workspace_root:root,
            output_directory,output_filename:restored.output_filename,
            ffmpeg_source:if a.value("ffmpeg-source")==Some("system") {FfmpegSource::System} else {FfmpegSource::Bundled},
        },Arc::new(move |event| {
            let (kind,mut value) = match event {
                kernel::Event::Progress(p) => {
                    event_run.progress(&p);
                    let mut v = serde_json::to_value(p).unwrap();
                    for field in ["downloadedBytes","totalBytes","bytesPerSecond","etaSeconds"] {if v.get(field).is_none() {v[field]=Value::Null;}}
                    ("progress",v)
                }
                kernel::Event::Tool(info) => {
                    let value = serde_json::to_value(info).unwrap();
                    *event_tool.lock().unwrap() = value.clone();
                    ("tool",value)
                }
            };
            value["taskId"]=json!(task_id);value["batchId"]=json!(batch_id);
            event_out.event(kind,value);
            if event_run.gone() {jobs.cancel(&job_id);}
        })).await
    }.await;
    let result = if run.gone() {
        Err(NativeError::new("CARD_GONE", "任务卡片已被删除"))
    } else {
        result
    };
    run.finish(&result);
    result.map(|r|json!({"id":e.id,"taskId":e.id,"batchId":e.batch_id,"ok":true,"result":r,"actualRange":run.card()["recipe"]["range"],"tool":tool.lock().unwrap().clone(),"warnings":warnings,"resumeCommand":resume_command(a,&e.id,false)}))
}
pub async fn run(a: &Args, c: &Context, argv: &[String]) -> Result<Document> {
    let root = c.env.workspace()?;
    let command = args::invocation(argv);
    let mut batch_id = None;
    let entries = if let Some(id) = a.value("resume") {
        vec![Entry {
            id: id.into(),
            spec: None,
            batch_id: None,
            index: 0,
            existing: true,
        }]
    } else if let Some(id) = a.value("resume-batch") {
        let manifest = batch::read(&c.env.paths, id)?;
        batch_id = Some(id.to_owned());
        manifest
            .entries
            .into_iter()
            .map(|e| Entry {
                id: e.id,
                spec: manifest.specs.get(&e.index).cloned(),
                batch_id: Some(id.into()),
                index: e.index,
                existing: true,
            })
            .collect()
    } else {
        let mut specs = if let Some(file) = a.value("recipe-file") {
            let file = absolute(file)?;
            grant(&c.env.paths, &file)?;
            // 配方文件属于用户输入，读取失败按参数错误返回，避免与运行期 IO 混淆。
            let metadata =
                std::fs::metadata(&file).map_err(|_| args::invalid("配方文件不存在或不可读"))?;
            if metadata.len() > 4 * 1024 * 1024 {
                return Err(args::invalid("配方文件超过4MiB"));
            }
            spec::recipes(
                &std::fs::read_to_string(&file)
                    .map_err(|_| args::invalid("配方文件不存在或不可读"))?,
            )?
        } else {
            vec![a.source_spec()?]
        };
        for spec in &mut specs {
            if let Some(out) = a.value("out") {
                spec.out = Some(out.into());
            }
            if let Some(name) = a.value("name") {
                spec.name = Some(name.into());
            }
            if let Some(enabled) = a.boolean("name-with-range")? {
                spec.name_with_range = enabled;
            }
            if let Some(out) = &spec.out {
                let out = absolute(out)?;
                grant(&c.env.paths, &out)?;
                spec.out = Some(paths::display(&out));
            } else {
                spec.out = Some(paths::display(&c.env.output_directory()?));
            }
        }
        let locks = cards::TaskLocks::default();
        if specs.len() > 1 {
            let manifest = batch::create(&c.env.paths, &locks, specs, &command)?;
            batch_id = Some(manifest.batch_id.clone());
            manifest
                .entries
                .into_iter()
                .map(|e| Entry {
                    id: e.id,
                    spec: manifest.specs.get(&e.index).cloned(),
                    batch_id: Some(manifest.batch_id.clone()),
                    index: e.index,
                    existing: false,
                })
                .collect()
        } else {
            let id = uuid::Uuid::new_v4().to_string();
            let spec = specs.remove(0);
            run::pending(
                &c.env.paths,
                &locks,
                run::PendingSeed {
                    id: &id,
                    batch_id: None,
                    batch_index: None,
                    spec: serde_json::to_value(&spec)?,
                    command: &command,
                },
            )?;
            vec![Entry {
                id,
                spec: Some(spec),
                batch_id: None,
                index: 0,
                existing: false,
            }]
        }
    };
    if let Some(id) = &batch_id {
        c.out.event(
            "batch",
            json!({"batchId":id,"resumeCommand":resume_command(a,id,true)}),
        );
    }
    for e in &entries {
        c.out.event("taskIdentity",json!({"taskId":e.id,"batchId":e.batch_id,"index":e.index,"resumeCommand":resume_command(a,&e.id,false)}));
    }
    let mut results = Vec::new();
    let mut code = 0;
    let mut skipped = 0;
    let mut deleted = 0;
    for e in &entries {
        if c.job.check().is_err() {
            code = 130;
            break;
        }
        match one(a, c, e, &root, entries.len() > 1).await {
            Ok(value) => {
                if value["skippedCompleted"] == true {
                    skipped += 1;
                }
                results.push(value);
            }
            Err(e2) if e2.code == "CARD_GONE" => return Err(e2),
            Err(e2) if e.existing && batch_id.is_some() && e2.code == "NOT_FOUND" => {
                deleted += 1;
                results.push(
                    json!({"id":e.id,"taskId":e.id,"batchId":e.batch_id,"ok":false,"deleted":true}),
                );
            }
            Err(e2) => {
                let next = output::exit_code(&e2);
                if code == 0 || next == 130 {
                    code = next;
                }
                results.push(json!({"id":e.id,"taskId":e.id,"batchId":e.batch_id,"ok":false,"error":output::error(&e2),"resumeCommand":resume_command(a,&e.id,false)}));
                if [130, 3, 4].contains(&next) {
                    break;
                }
            }
        }
    }
    if c.job.check().is_err() {
        code = 130;
    }
    let succeeded = results.iter().filter(|v| v["ok"] == true).count() - skipped;
    let failed = results
        .iter()
        .filter(|v| v["ok"] == false && v["deleted"] != true)
        .count();
    let remaining = entries.len() - results.len();
    let mut human = results
        .iter()
        .map(|v| {
            if v["ok"] == true {
                format!(
                    "{}{} → {}",
                    v["id"].as_str().unwrap_or(""),
                    if v["skippedCompleted"] == true {
                        "（已完成，跳过）"
                    } else {
                        " 已完成"
                    },
                    v["result"]["outputPath"].as_str().unwrap_or("")
                )
            } else if v["deleted"] == true {
                format!("{} 已删除，跳过", v["id"].as_str().unwrap_or(""))
            } else {
                format!(
                    "{}：{}\n续传：{}",
                    v["id"].as_str().unwrap_or(""),
                    v["error"]["message"].as_str().unwrap_or(""),
                    v["resumeCommand"].as_str().unwrap_or("")
                )
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    human.push_str(&format!("\n成功 {succeeded} · 失败 {failed} · 剩余 {remaining} · 跳过已完成 {skipped} · 已删除 {deleted}"));
    for value in &results {
        if let Some(range) = value["actualRange"].as_object() {
            human.push_str(&format!(
                "\n实际区间：{} → {} 秒",
                range["startSeconds"], range["endSeconds"]
            ));
        }
        for field in ["subtitlePath", "danmakuXmlPath", "danmakuAssPath"] {
            if let Some(path) = value["result"][field].as_str() {
                if Some(path) == value["result"]["outputPath"].as_str() {
                    continue;
                }
                let label = if value["result"]["outputKind"] == "danmaku" {
                    "弹幕文件"
                } else {
                    "附带文件"
                };
                human.push_str(&format!("\n{label}：{path}"));
            }
        }
        for field in [&value["warnings"], &value["result"]["companionWarnings"]] {
            if let Some(warnings) = field.as_array() {
                for warning in warnings.iter().filter_map(Value::as_str) {
                    human.push_str(&format!("\n警告：{warning}"));
                }
            }
        }
    }
    if let Some(id) = &batch_id {
        human.push_str(&format!(
            "\n批次 {id}\n续跑：{}",
            resume_command(a, id, true)
        ));
    }
    let mut value = json!({"results":results,"batchId":batch_id,"succeeded":succeeded,"failed":failed,"remaining":remaining,"skippedCompleted":skipped,"deleted":deleted,"status":if code==130 {"cancelled"} else if code==0 {"success"} else if succeeded+skipped>0 {"partial"} else {"failed"}});
    if let Some(id) = &batch_id {
        value["resumeCommand"] = json!(resume_command(a, id, true));
    }
    Ok(Document { value, human, code })
}
