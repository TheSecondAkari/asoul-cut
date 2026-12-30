//! 认证、元数据与分页共享单进程门控；Cookie 只在 Rust 内存/系统凭据库。
pub mod auth;
pub mod danmaku;
pub mod normalize;

use crate::{
    error::{NativeError, Result},
    http::{self, Http, TextRequest, TextResult},
    jobs::Job,
};
use serde_json::Value;
use std::time::Duration;
use tokio::{sync::Mutex, time::Instant};

struct Gate {
    next: Instant,
    blocked: Instant,
}
pub struct Bilibili {
    gate: Mutex<Gate>,
    session: Mutex<Option<auth::Session>>,
    // 换号/恢复/退出串行，防止较早的在线登录在退出后重新写回凭据。
    auth_operation: Mutex<()>,
}
impl Default for Bilibili {
    fn default() -> Self {
        Self {
            gate: Mutex::new(Gate {
                next: Instant::now(),
                blocked: Instant::now(),
            }),
            session: Mutex::new(None),
            auth_operation: Mutex::new(()),
        }
    }
}
pub(crate) async fn wait(job: &Job, duration: Duration) -> Result<()> {
    tokio::select! { biased;
        _ = job.cancelled() => Err(NativeError::cancelled()),
        _ = tokio::time::sleep(duration) => job.check(),
    }
}
impl Bilibili {
    pub(crate) async fn protobuf(
        &self,
        http: &Http,
        job: &Job,
        url: String,
        referer: &str,
    ) -> Result<Vec<u8>> {
        let cookie = self.session.lock().await.as_ref().map(|s| s.cookie.clone());
        for attempt in 0..3 {
            let mut gate = tokio::select! { biased;
                _ = job.cancelled() => return Err(NativeError::cancelled()),
                gate = self.gate.lock() => gate,
            };
            if gate.blocked > Instant::now() {
                return Err(NativeError::new(
                    "RATE_LIMITED",
                    "B 站限制了请求频率，请稍后重试",
                ));
            }
            if let Some(delay) = gate.next.checked_duration_since(Instant::now()) {
                wait(job, delay).await?;
            }
            let response = http::fetch_bytes_for_job(
                http::BytesRequest {
                    url: url.clone(),
                    allowed_hosts: http::policy::API_HOSTS
                        .iter()
                        .map(|s| (*s).into())
                        .collect(),
                    max_time_seconds: Some(30),
                    cookie_header: cookie.clone(),
                    referer: Some(referer.into()),
                },
                job,
                http,
            )
            .await;
            gate.next = Instant::now() + Duration::from_secs(1);
            let result = match response {
                Ok(r) if [412, 429].contains(&r.http_status) || r.retry_after_ms.is_some() => {
                    gate.blocked = Instant::now()
                        + Duration::from_millis(r.retry_after_ms.unwrap_or(0).max(60000));
                    Err(NativeError::new(
                        "RATE_LIMITED",
                        "B 站限制了请求频率，弹幕获取已暂停",
                    ))
                }
                Ok(r) if [500, 502, 503, 504].contains(&r.http_status) => {
                    Err(NativeError::new("NETWORK_ERROR", "B 站服务暂时不可用"))
                }
                Ok(r) if r.http_status != 200 => Err(NativeError::new(
                    "HTTP_ERROR",
                    format!("B 站弹幕服务响应异常（{}）", r.http_status),
                )),
                Ok(r) => Ok(r.bytes),
                Err(e) => Err(e),
            };
            drop(gate);
            if attempt == 2
                || !result
                    .as_ref()
                    .err()
                    .is_some_and(|e| e.code == "NETWORK_ERROR")
            {
                return result;
            }
            wait(job, Duration::from_secs(if attempt == 0 { 2 } else { 5 })).await?;
        }
        unreachable!()
    }
    pub async fn resolve_video(
        &self,
        http: &Http,
        job: &Job,
        source: &str,
    ) -> Result<crate::algorithms::planner::Video> {
        let (bvid, page) = normalize::reference(source)?;
        let referer = normalize::canonical(&bvid, page)?;
        let data = self
            .metadata(
                http,
                job,
                format!("https://api.bilibili.com/x/web-interface/view?bvid={bvid}"),
                &referer,
            )
            .await?;
        normalize::video(&data, &bvid, page)
    }
    pub async fn resolve_subtitles(
        &self,
        http: &Http,
        job: &Job,
        video: &crate::algorithms::planner::Video,
        part: &crate::algorithms::planner::Part,
    ) -> Result<Vec<crate::algorithms::planner::Subtitle>> {
        if !video
            .parts
            .iter()
            .any(|p| p.cid == part.cid && p.page == part.page)
        {
            return Err(NativeError::new(
                "INVALID_SOURCE",
                "所选分 P 不属于当前视频",
            ));
        }
        let referer = normalize::canonical(&video.bvid, part.page)?;
        let data = self
            .metadata(
                http,
                job,
                format!(
                    "https://api.bilibili.com/x/player/wbi/v2?aid={}&cid={}",
                    video.aid, part.cid
                ),
                &referer,
            )
            .await?;
        Ok(normalize::subtitles(&data))
    }
    pub async fn resolve_playable(
        &self,
        http: &Http,
        job: &Job,
        video: crate::algorithms::planner::Video,
        part: crate::algorithms::planner::Part,
        include_subtitles: bool,
        allow_empty_video: bool,
    ) -> Result<normalize::Playable> {
        if !video
            .parts
            .iter()
            .any(|p| p.cid == part.cid && p.page == part.page)
        {
            return Err(NativeError::new(
                "INVALID_SOURCE",
                "所选分 P 不属于当前视频",
            ));
        }
        let referer = normalize::canonical(&video.bvid, part.page)?;
        let play = self.metadata(http, job, format!("https://api.bilibili.com/x/player/playurl?bvid={}&cid={}&fnver=0&fnval=4048&fourk=1&qn=127", video.bvid, part.cid), &referer).await?;
        let mut player = Value::Null;
        let mut subtitle_error = None;
        if include_subtitles {
            match self
                .metadata(
                    http,
                    job,
                    format!(
                        "https://api.bilibili.com/x/player/wbi/v2?aid={}&cid={}",
                        video.aid, part.cid
                    ),
                    &referer,
                )
                .await
            {
                Ok(data) => player = data,
                Err(error)
                    if ["CANCELLED", "NOT_LOGGED_IN", "RATE_LIMITED"].contains(&error.code) =>
                {
                    return Err(error)
                }
                Err(error) => subtitle_error = Some(error.message),
            }
        }
        normalize::playable(
            video,
            part,
            &play,
            &player,
            subtitle_error,
            allow_empty_video,
        )
    }
    pub fn collection_reference(source: &str) -> Result<(u64, u64)> {
        let url = url::Url::parse(source.trim())
            .map_err(|_| NativeError::new("INVALID_SOURCE", "合集链接格式无效"))?;
        let segments = url.path().trim_matches('/').split('/').collect::<Vec<_>>();
        if url.scheme() != "https"
            || url.host_str() != Some("space.bilibili.com")
            || !(segments.len() == 2 && segments[1] == "detail"
                || segments.len() == 3
                    && segments[1] == "channel"
                    && segments[2] == "collectiondetail")
        {
            return Err(NativeError::new("INVALID_SOURCE", "仅支持 UP 主合集链接"));
        }
        let mid = segments[0]
            .parse::<u64>()
            .ok()
            .filter(|n| *n > 0 && *n <= 9_007_199_254_740_991)
            .ok_or_else(|| NativeError::new("INVALID_SOURCE", "合集链接缺少有效的 UP 主 ID"))?;
        let id = url
            .query_pairs()
            .find(|(k, _)| k == "sid")
            .and_then(|(_, v)| v.parse::<u64>().ok())
            .filter(|n| *n > 0 && *n <= 9_007_199_254_740_991)
            .ok_or_else(|| NativeError::new("INVALID_SOURCE", "合集链接缺少有效的 sid"))?;
        Ok((mid, id))
    }
    pub async fn resolve_collection(
        &self,
        http: &Http,
        job: &Job,
        mut collection: normalize::Collection,
        on_progress: impl Fn(u64, u64) + Send + Sync,
    ) -> Result<normalize::Collection> {
        if collection.complete {
            return Ok(collection);
        }
        use std::collections::{HashMap, HashSet};
        let sections: HashMap<_, _> = collection
            .entries
            .iter()
            .map(|e| (e.bvid.clone(), e.section.clone()))
            .collect();
        let mut entries = Vec::new();
        let mut seen = HashSet::new();
        let mut expected = None;
        let mut received = 0;
        let mut meta_name = None;
        for page in 1..=10000u64 {
            let data = self.metadata(http, job, format!("https://api.bilibili.com/x/polymer/web-space/seasons_archives_list?mid={}&season_id={}&sort_reverse=false&page_num={page}&page_size=30", collection.mid, collection.id), &format!("https://space.bilibili.com/{}",collection.mid)).await?;
            let total = data["page"]["total"]
                .as_u64()
                .ok_or_else(normalize::schema)?;
            if data["page"]["page_num"].as_u64() != Some(page)
                || expected.is_some_and(|t| t != total)
            {
                return Err(NativeError::new(
                    "COLLECTION_CHANGED",
                    "合集内容在加载期间发生变化，请重新解析",
                ));
            }
            expected = Some(total);
            if let Some(name) = data["meta"]["name"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
            {
                meta_name = Some(name.trim().to_owned());
            }
            let archives = data["archives"].as_array().ok_or_else(normalize::schema)?;
            let previous = seen.len();
            for archive in archives {
                let bvid = normalize::text(&archive["bvid"])?;
                if !normalize::valid_bvid(&bvid) {
                    return Err(normalize::schema());
                }
                if !seen.insert(bvid.clone()) {
                    continue;
                }
                entries.push(normalize::Entry {
                    section: sections.get(&bvid).cloned().unwrap_or_default(),
                    title: archive["title"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or(&bvid)
                        .into(),
                    bvid,
                    order: entries.len() + 1,
                    preview: None,
                });
            }
            received += archives.len() as u64;
            on_progress(received, total);
            if received == total {
                collection.entries = entries;
                collection.total = expected;
                collection.complete = true;
                if collection.title.is_empty() {
                    collection.title = meta_name.unwrap_or_else(|| "视频合集".into());
                }
                return Ok(collection);
            }
            if received > total || seen.len() == previous {
                return Err(NativeError::new(
                    "COLLECTION_INCOMPLETE",
                    "合集分页未完整返回，请稍后重新加载",
                ));
            }
        }
        Err(NativeError::new(
            "COLLECTION_INCOMPLETE",
            "合集分页超过安全上限",
        ))
    }
    async fn request(
        &self,
        http: &Http,
        job: &Job,
        url: String,
        referer: &str,
        cookie: Option<String>,
    ) -> Result<(Value, TextResult)> {
        for attempt in 0..3 {
            let mut gate = tokio::select! { biased;
                _ = job.cancelled() => return Err(NativeError::cancelled()),
                gate = self.gate.lock() => gate,
            };
            if Instant::now() < gate.blocked {
                return Err(NativeError::new(
                    "RATE_LIMITED",
                    "B 站解析已暂停，请稍后重试",
                ));
            }
            if let Some(delay) = gate.next.checked_duration_since(Instant::now()) {
                wait(job, delay).await?;
            }
            job.check()?;
            let result = http::fetch_text_for_job(
                TextRequest {
                    url: url.clone(),
                    allowed_hosts: http::policy::API_HOSTS
                        .iter()
                        .map(|s| (*s).into())
                        .collect(),
                    max_time_seconds: Some(30),
                    cookie_header: cookie.clone(),
                    referer: Some(referer.into()),
                },
                job,
                http,
            )
            .await;
            // 锁持有到真实网络操作收尾；失败/取消也不能绕过下一次间隔。
            gate.next = Instant::now() + Duration::from_secs(1);
            let mut retry = false;
            let result = match result {
                Ok(response) => {
                    if [412, 429].contains(&response.http_status)
                        || response.retry_after_ms.is_some()
                    {
                        gate.blocked = Instant::now()
                            + Duration::from_millis(
                                response.retry_after_ms.unwrap_or(0).max(60000),
                            );
                        Err(NativeError::new(
                            "RATE_LIMITED",
                            "B 站限制了请求频率，请稍后重试",
                        ))
                    } else if [500, 502, 503, 504].contains(&response.http_status) {
                        retry = true;
                        Err(NativeError::new("NETWORK_ERROR", "B 站服务暂时不可用"))
                    } else if response.http_status != 200 {
                        Err(NativeError::new(
                            "HTTP_ERROR",
                            format!("B 站服务响应异常（{}）", response.http_status),
                        ))
                    } else {
                        let body: Value = serde_json::from_str(&response.body).map_err(|_| {
                            NativeError::new("API_SCHEMA", "B 站接口未返回有效 JSON")
                        })?;
                        let code = body
                            .get("code")
                            .and_then(Value::as_i64)
                            .ok_or_else(|| NativeError::new("API_SCHEMA", "B 站接口缺少状态码"))?;
                        if [-352, -412, -509, -799].contains(&code)
                            || body["data"].get("v_voucher").is_some()
                        {
                            gate.blocked = Instant::now() + Duration::from_secs(60);
                            Err(NativeError::new(
                                "RATE_LIMITED",
                                "B 站要求访问验证，请稍后重试",
                            ))
                        } else if code == -101 {
                            Err(NativeError::new("NOT_LOGGED_IN", "登录已失效，请重新登录"))
                        } else if code == -404 {
                            Err(NativeError::new("NOT_FOUND", "视频不存在"))
                        } else if code == 62002 {
                            Err(NativeError::new(
                                "NOT_FOUND",
                                "视频不存在或不可见（私享、已删除或充电专属）",
                            ))
                        } else if code != 0 {
                            // 不透传接口 message，避免协议输出包含凭据/签名地址。
                            Err(NativeError::new(
                                "API_ERROR",
                                format!("B 站接口返回错误（{code}）"),
                            ))
                        } else {
                            let data = body
                                .get("data")
                                .or_else(|| body.get("result"))
                                .filter(|v| !v.is_null())
                                .ok_or_else(|| NativeError::new("API_SCHEMA", "B 站接口缺少数据"))?
                                .clone();
                            Ok((data, response))
                        }
                    }
                }
                Err(error) => {
                    retry = error.code == "NETWORK_ERROR";
                    Err(error)
                }
            };
            drop(gate);
            if !retry || attempt == 2 {
                return result;
            }
            wait(job, Duration::from_secs(if attempt == 0 { 2 } else { 5 })).await?;
        }
        unreachable!()
    }
    pub(crate) async fn metadata(
        &self,
        http: &Http,
        job: &Job,
        url: String,
        referer: &str,
    ) -> Result<Value> {
        let cookie = self.session.lock().await.as_ref().map(|s| s.cookie.clone());
        self.request(http, job, url, referer, cookie)
            .await
            .map(|(data, _)| data)
    }
}
