//! 字幕/弹幕固定旧样本，以及失败边界；不联网、不读取真实账号。
use super::*;
use crate::bilibili::danmaku;
use serde_json::Value;

fn hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}
#[test]
fn legacy_subtitle_protobuf_xml_and_ass() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../fixtures/companion-golden.json")).unwrap();
    for sample in fixture["subtitle"].as_array().unwrap() {
        let range =
            serde_json::from_value::<Option<planner::TimeRange>>(sample["range"].clone()).unwrap();
        assert_eq!(
            subtitle::srt(sample["document"].as_str().unwrap(), range.as_ref()).unwrap(),
            sample["expected"].as_str().unwrap()
        );
    }
    let dm = &fixture["danmaku"];
    let items = danmaku::decode(&hex(dm["hex"].as_str().unwrap())).unwrap();
    let expected: Vec<danmaku::Item> = serde_json::from_value(dm["items"].clone()).unwrap();
    assert_eq!(items, expected);
    for sample in dm["outputs"].as_array().unwrap() {
        let range =
            serde_json::from_value::<Option<planner::TimeRange>>(sample["range"].clone()).unwrap();
        assert_eq!(
            danmaku::xml(&items, range.as_ref()),
            sample["xml"].as_str().unwrap()
        );
        assert_eq!(
            danmaku::ass(&items, range.as_ref()),
            sample["ass"].as_str().unwrap()
        );
    }
    assert!(danmaku::decode(&[10, 255]).is_err());
    assert!(danmaku::decode(&[10, 2, 8, 128]).is_err());
    assert_eq!(
        subtitle::srt("{\"body\":[]}", None).unwrap_err().code,
        "EMPTY_SUBTITLE"
    );
}

#[tokio::test]
async fn execution_guard_blocks_second_writer_and_cleanup() {
    let base = std::env::temp_dir().join(format!("guard-smoke-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&base).unwrap();
    let paths = Paths::initialize(
        base.join("data"),
        base.join("cache"),
        base.join("downloads"),
        base.clone(),
    )
    .unwrap();
    let root = paths.temp.join("tasks");
    std::fs::create_dir_all(&root).unwrap();
    let id = uuid::Uuid::new_v4().to_string();
    let cwd = workspace(&paths, &root, &id).unwrap();
    let guard = execution_guard(&paths, &cwd).unwrap();
    assert_eq!(execution_guard(&paths, &cwd).unwrap_err().code, "TASK_BUSY");
    assert_eq!(
        remove_artifacts(&paths, &root, &id).await.unwrap_err().code,
        "TASK_BUSY"
    );
    assert!(cwd.is_dir());
    drop(guard);
    remove_artifacts(&paths, &root, &id).await.unwrap();
    assert!(!cwd.exists());
    std::fs::remove_dir_all(base).unwrap();
}

#[tokio::test]
async fn standalone_danmaku_pair_preserves_text_and_rolls_back_failure() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../fixtures/companion-golden.json")).unwrap();
    let items = crate::bilibili::danmaku::decode(&hex(fixture["danmaku"]["hex"].as_str().unwrap()))
        .unwrap();
    let base = std::env::temp_dir().join(format!("danmaku-export-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&base).unwrap();
    let paths = Paths::initialize(
        base.join("data"),
        base.join("cache"),
        base.join("downloads"),
        base.clone(),
    )
    .unwrap();
    let cwd = paths.temp.join("danmaku");
    let output = paths.downloads.clone();
    std::fs::create_dir_all(&cwd).unwrap();
    std::fs::create_dir_all(&output).unwrap();
    let jobs = crate::jobs::Jobs::default();
    let id = jobs.reserve().unwrap();
    let job = jobs.start(&id).unwrap();
    // 仅 ASS 冲突时也整对改名，原文件不覆盖。
    std::fs::write(output.join("弹幕.ass"), "keep").unwrap();
    for sample in fixture["danmaku"]["outputs"].as_array().unwrap() {
        let range =
            serde_json::from_value::<Option<planner::TimeRange>>(sample["range"].clone()).unwrap();
        let (xml, ass) = super::danmaku::publish_pair(
            &job,
            &paths,
            &items,
            range.as_ref(),
            &cwd,
            &output,
            "弹幕",
        )
        .await
        .unwrap();
        assert_eq!(xml.file_stem(), ass.file_stem());
        assert_eq!(
            std::fs::read_to_string(&xml).unwrap(),
            sample["xml"].as_str().unwrap()
        );
        assert_eq!(
            std::fs::read_to_string(&ass).unwrap(),
            sample["ass"].as_str().unwrap()
        );
        std::fs::remove_file(xml).unwrap();
        std::fs::remove_file(ass).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(output.join("弹幕.ass")).unwrap(),
        "keep"
    );
    assert_eq!(
        super::danmaku::publish_pair(&job, &paths, &[], None, &cwd, &output, "empty",)
            .await
            .unwrap_err()
            .code,
        "EMPTY_DANMAKU"
    );
    // XML 发布后，ASS 临时文件写入失败；已发布的 XML 必须回滚。
    std::fs::create_dir(cwd.join("danmaku.ass")).unwrap();
    assert!(
        super::danmaku::publish_pair(&job, &paths, &items, None, &cwd, &output, "failed",)
            .await
            .is_err()
    );
    assert!(!output.join("failed.xml").exists());
    assert!(!output.join("failed.ass").exists());
    jobs.cancel(&id);
    assert_eq!(
        super::danmaku::publish_pair(&job, &paths, &items, None, &cwd, &output, "cancelled",)
            .await
            .unwrap_err()
            .code,
        "CANCELLED"
    );
    assert!(!output.join("cancelled.xml").exists());
    std::fs::remove_dir_all(base).unwrap();
}

#[cfg(unix)]
#[test]
fn redirected_task_directory_cannot_be_deleted() {
    let base = std::env::temp_dir().join(format!("workspace-smoke-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&base).unwrap();
    let paths = Paths::initialize(
        base.join("data"),
        base.join("cache"),
        base.join("downloads"),
        base.clone(),
    )
    .unwrap();
    let root = paths.temp.join("tasks");
    let target = paths.data.join("keep");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::create_dir_all(&target).unwrap();
    let id = uuid::Uuid::new_v4().to_string();
    std::os::unix::fs::symlink(&target, root.join(&id)).unwrap();
    assert_eq!(
        workspace(&paths, &root, &id).unwrap_err().code,
        "INVALID_WORKSPACE"
    );
    assert!(target.is_dir());
    std::fs::remove_dir_all(base).unwrap();
}
