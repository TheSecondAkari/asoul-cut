use crate::{args::Args, output::Document, Context};
use asoul_cut_core::{
    algorithms::{matching, planner::Track},
    bilibili::{normalize, Bilibili},
    error::Result,
    export::preview,
};
use serde_json::{json, Value};
fn track(t: &Track) -> Value {
    let mut v = serde_json::to_value(t).expect("track serialization");
    v.as_object_mut().unwrap().remove("urls");
    v
}
pub async fn run(a: &Args, c: &Context, logged_in: bool) -> Result<Document> {
    let source = &a.positional[0];
    if source.contains("space.bilibili.com/") {
        if a.value("page").is_some() || a.flag("all-parts") || a.flag("boundaries") {
            return Err(crate::args::invalid("合集链接不接受分 P/边界选项"));
        }
        let (mid, id) = Bilibili::collection_reference(source)?;
        let collection = c
            .bili
            .resolve_collection(
                &c.http,
                &c.job,
                normalize::Collection {
                    id,
                    mid,
                    title: String::new(),
                    total: None,
                    complete: false,
                    entries: vec![],
                },
                |n, total| {
                    c.out.event(
                        "progress",
                        json!({"stage":"resolving","message":format!("加载合集 {n}/{total}")}),
                    )
                },
            )
            .await?;
        let human = format!(
            "合集：{}（{} 个视频）\n{}",
            collection.title,
            collection.entries.len(),
            collection
                .entries
                .iter()
                .map(|e| format!("{}. {} {}", e.order, e.title, e.bvid))
                .collect::<Vec<_>>()
                .join("\n")
        );
        return Ok(Document::success(
            json!({"kind":"collection","loggedIn":logged_in,"degraded":!logged_in,"collection":collection}),
            human,
        ));
    }
    let (_, referenced_page) = normalize::reference(source)?;
    let video = c.bili.resolve_video(&c.http, &c.job, source).await?;
    let page = a.number("page")?.unwrap_or(referenced_page);
    if !video.parts.iter().any(|p| p.page == page) {
        return Err(crate::args::invalid("指定分 P 不存在"));
    }
    let prefs: matching::Preferences = serde_json::from_value(c.env.settings["qualityPreferences"].clone()).unwrap_or_else(|_| serde_json::from_value(json!({"outputKind":"video","maxHeight":0,"videoCodec":"h264","audioCodec":"aac","allowFallback":true})).unwrap());
    let mut resolved = Vec::new();
    let mut human = format!(
        "{}\nBV: {} · UP: {} · {:.3} 秒\n",
        video.title, video.bvid, video.owner.name, video.duration_seconds
    );
    if !logged_in {
        human.push_str("匿名解析：通常最高480P，字幕可能缺失；auth login 登录后查看完整清单。\n");
    }
    for part in &video.parts {
        human.push_str(&format!(
            "P{} · {:.3} 秒 · {}\n",
            part.page, part.duration_seconds, part.title
        ));
        if !a.flag("all-parts") && part.page != page {
            continue;
        }
        let p = c
            .bili
            .resolve_playable(&c.http, &c.job, video.clone(), part.clone(), true, true)
            .await?;
        let matched = matching::select(&p.qualities, &p.audio_tracks, &prefs, None);
        let mut catalog = json!({"qualities":p.qualities.iter().map(|q|json!({"id":q.id,"key":q.key,"label":q.label,"access":q.access,"video":track(&q.video)})).collect::<Vec<_>>(),"audioTracks":p.audio_tracks.iter().map(track).collect::<Vec<_>>(),"subtitles":p.subtitles.iter().map(|s|json!({"id":s.id,"language":s.language,"label":s.label,"sourceKind":s.source_kind})).collect::<Vec<_>>(),"subtitleError":p.subtitle_error});
        let mut shaped = json!({"page":part.page,"cid":part.cid,"title":part.title,"durationSeconds":part.duration_seconds,"catalog":catalog.take(),"recipeCandidate":{"bvid":video.bvid,"page":part.page,"kind":"video","scope":"full","qualityId":matched.quality.as_ref().map(|q|q.id),"audioId":matched.audio.as_ref().map(|t|t.id),"videoCodec":c.env.settings["qualityPreferences"]["videoCodec"].as_str().unwrap_or("h264"),"audioCodec":c.env.settings["qualityPreferences"]["audioCodec"].as_str().unwrap_or("aac"),"allowFallback":prefs.allow_fallback,"matchWarnings":matched.reasons,"matchError":matched.error}});
        // Recipe option fields omitted when unavailable; null is reserved for output metadata.
        let recipe = shaped["recipeCandidate"].as_object_mut().unwrap();
        recipe.retain(|_, v| !v.is_null());
        if a.flag("boundaries") {
            if let Some(q) = &matched.quality {
                let b = preview::resolve(
                    &c.job,
                    &c.env.paths,
                    &c.http,
                    preview::Request {
                        video: video.clone(),
                        part: part.clone(),
                        track: q.video.clone(),
                        kind: "video".into(),
                    },
                )
                .await?;
                shaped["boundaries"] = json!({"qualityId":q.id,"videoTrackKey":normalize::track_key(&q.video),"startTimes":b.start_times,"endTimes":b.end_times});
            } else {
                shaped["boundaries"] = json!({"error":"无可用视频轨"});
            }
        }
        human.push_str(&format!("P{} 轨道：\n", part.page));
        for q in &p.qualities {
            human.push_str(&format!(
                "  qn={} {} [{}] {} {}×{}\n",
                q.id,
                q.label,
                q.access,
                q.video.codecs,
                q.video.width.unwrap_or(0),
                q.video.height.unwrap_or(0)
            ));
        }
        for t in &p.audio_tracks {
            human.push_str(&format!(
                "  audioId={} {} {:.0} kbps\n",
                t.id,
                t.codecs,
                t.bandwidth / 1000.0
            ));
        }
        for s in &p.subtitles {
            human.push_str(&format!(
                "  subtitleId={} [{}] {} · {}\n",
                s.id, s.language, s.label, s.source_kind
            ));
        }
        if a.flag("boundaries") {
            human.push_str(&format!("  切片边界：{}\n", shaped["boundaries"]));
        }
        resolved.push(shaped);
    }
    let mut safe_video = serde_json::to_value(&video)?;
    safe_video.as_object_mut().unwrap().remove("parts");
    Ok(Document::success(
        json!({"kind":"video","loggedIn":logged_in,"degraded":!logged_in,"degradedReason":if logged_in {None} else {Some("anonymous: low quality; subtitles may be missing")},"video":safe_video,"parts":video.parts,"selectedPage":page,"collection":video.collection,"collectionError":video.collection_error,"resolvedParts":resolved}),
        human.trim_end().into(),
    ))
}
