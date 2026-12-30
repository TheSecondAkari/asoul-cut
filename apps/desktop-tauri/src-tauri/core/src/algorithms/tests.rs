//! 固定迁移前 TS 输出：无需 Node/网络/GUI 即可检验原生内核。
use super::*;
use serde_json::{json, Value};

fn golden() -> Value {
    serde_json::from_str(include_str!("../../fixtures/legacy-golden.json")).unwrap()
}
fn equivalent(actual: &Value, expected: &Value) {
    match (actual, expected) {
        (Value::Number(a), Value::Number(b)) => assert!(
            (a.as_f64().unwrap() - b.as_f64().unwrap()).abs() < 1e-8,
            "{actual} != {expected}"
        ),
        (Value::Array(a), Value::Array(b)) => {
            assert_eq!(a.len(), b.len());
            for (a, b) in a.iter().zip(b) {
                equivalent(a, b);
            }
        }
        (Value::Object(a), Value::Object(b)) => {
            assert_eq!(a.len(), b.len(), "{actual} != {expected}");
            for (key, b) in b {
                equivalent(a.get(key).unwrap(), b);
            }
        }
        _ => assert_eq!(actual, expected),
    }
}
fn hex(value: &str) -> Vec<u8> {
    value
        .as_bytes()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
        .collect()
}
#[test]
fn legacy_sidx_boundaries_clips_and_box_limits() {
    for case in golden()["indexes"].as_array().unwrap() {
        let bytes = hex(case["hex"].as_str().unwrap());
        let range = serde_json::from_value(case["range"].clone()).unwrap();
        let index = sidx::parse(&bytes, range).unwrap();
        equivalent(&serde_json::to_value(&index).unwrap(), &case["index"]);
        let boundaries = sidx::boundaries(&index).unwrap();
        equivalent(
            &serde_json::to_value(boundaries).unwrap(),
            &json!({
                "startTimes": case["boundaries"]["startTimes"], "endTimes": case["boundaries"]["endTimes"],
            }),
        );
        for clip in case["clips"].as_array().unwrap() {
            let input = &clip["input"];
            let plan = sidx::clip(
                &index,
                input["start"].as_f64().unwrap(),
                input["end"].as_f64().unwrap(),
                input["video"].as_bool().unwrap(),
            )
            .unwrap();
            equivalent(&serde_json::to_value(plan).unwrap(), &clip["expected"]);
        }
        assert!(sidx::parse(&bytes[..bytes.len() / 2], range).is_err());
        assert!(sidx::clip(&index, 100.0, 101.0, true).is_err());
    }
    let mut bytes = hex(golden()["indexes"][0]["hex"].as_str().unwrap());
    // box size 宣称 32 字节，reference 表实际在 padding 中；必须拒绝。
    bytes[16..20].copy_from_slice(&32u32.to_be_bytes());
    assert!(sidx::parse(
        &bytes,
        sidx::ByteRange {
            start: 16,
            end: bytes.len() as u64 - 1
        }
    )
    .is_err());
    for range in ["0-0", "7-99"] {
        assert!(sidx::parse_range(range).is_ok());
    }
    for range in ["-1-3", "3-2", "9007199254740992-9007199254740993", " 0-1"] {
        assert!(sidx::parse_range(range).is_err());
    }
}
#[test]
fn legacy_layout_fingerprint_and_checkpoint() {
    let golden = golden();
    for case in golden["layouts"].as_array().unwrap() {
        let range = serde_json::from_value(case["range"].clone()).unwrap();
        let chunks = download::chunks(range, case["prefix"].as_str().unwrap()).unwrap();
        equivalent(&serde_json::to_value(chunks).unwrap(), &case["expected"]);
    }
    for case in golden["fingerprints"].as_array().unwrap() {
        assert_eq!(
            download::fingerprint(case["input"].as_str().unwrap()),
            case["expected"]
        );
    }
    let expected: download::Checkpoint =
        serde_json::from_value(golden["checkpoint"].clone()).unwrap();
    let parsed = download::checkpoint(&golden["checkpoint"].to_string(), &expected).unwrap();
    equivalent(
        &serde_json::to_value(parsed).unwrap(),
        &golden["checkpoint"],
    );
    let mut broken = golden["checkpoint"].clone();
    broken["completed"] = json!([0, 0]);
    assert!(download::checkpoint(&broken.to_string(), &expected).is_none());
    broken["completed"] = json!([]);
    broken["chunks"][0]["end"] = json!(0);
    assert!(download::checkpoint(&broken.to_string(), &expected).is_none());
    assert!(download::chunks(sidx::ByteRange { start: 0, end: 1 }, "../escape").is_err());
}
#[test]
fn legacy_names_space_and_export_plans() {
    let golden = golden();
    for case in golden["names"].as_array().unwrap() {
        assert_eq!(
            naming::output_filename(case["input"].as_str().unwrap()),
            case["expected"]
        );
    }
    for case in golden["budgets"].as_array().unwrap() {
        let input = serde_json::from_value(case["input"].clone()).unwrap();
        equivalent(
            &serde_json::to_value(space::calculate(&input).unwrap()).unwrap(),
            &case["expected"],
        );
    }
    for case in golden["plans"].as_array().unwrap() {
        let input = serde_json::from_value(case["input"].clone()).unwrap();
        let mut actual = serde_json::to_value(planner::create(input).unwrap()).unwrap();
        // 选择模型 optional 字段显式 null；对照计划确定字段，selection 由解析迁移另验。
        actual.as_object_mut().unwrap().remove("selection");
        let mut expected = case["expected"].clone();
        expected.as_object_mut().unwrap().remove("selection");
        equivalent(&actual, &expected);
    }
    let mut invalid = golden["plans"][1]["input"].clone();
    invalid["startSeconds"] = json!(8.5);
    assert!(planner::create(serde_json::from_value(invalid).unwrap()).is_err());
    assert!(space::windows_paths("C:\\out", "C:\\cache").is_ok());
    assert!(space::windows_paths("\\\\server\\share", "C:\\cache").is_err());
    assert!(space::windows_paths(&format!("C:\\{}", "a".repeat(150)), "C:\\cache").is_err());
}
