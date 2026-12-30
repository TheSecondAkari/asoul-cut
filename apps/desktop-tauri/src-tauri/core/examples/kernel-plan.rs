//! 独立原生调用证明：不初始化 Tauri，不加载 WebView/JS，不访问网络/凭据。
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../fixtures/legacy-golden.json"))?;
    let input = serde_json::from_value(fixture["plans"][1]["input"].clone())?;
    let plan = asoul_cut_core::algorithms::planner::create(input)?;
    println!(
        "{}",
        serde_json::json!({
            "scope": plan.scope,
            "outputKind": plan.output_kind,
            "range": plan.range,
            "videoTrackPlan": plan.video_track_plan,
            "estimatedBytes": plan.estimated_bytes,
            "outputExtension": plan.output_extension,
        })
    );
    Ok(())
}
