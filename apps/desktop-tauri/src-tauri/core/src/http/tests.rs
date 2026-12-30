//! 本地受控响应只测试传输内核；生产 URL 校验没有 localhost/明文豁免。
use super::*;
use reqwest::header::{HeaderMap, HeaderValue};
use std::{
    io::{Read, Write},
    net::TcpListener,
    path::PathBuf,
    thread,
};

#[test]
fn policy_rejects_escape_and_changed_ranges() {
    // 媒体地址：https + 公网主机，内网、回环与凭据仍拒绝。
    for value in [
        "http://api.bilibili.com/x",
        "https://user@api.bilibili.com/",
        "https://localhost/",
        "https://127.0.0.1/x",
        "https://192.168.1.10/x",
        "https://printer.local/x",
        "https://[::1]/x",
    ] {
        assert!(policy::url(value, None).is_err(), "{value}");
    }
    // CDN 域名会轮换（含第三方 PCDN）与非 443 端口，不再按后缀白名单拒绝。
    for value in [
        "https://cn-a.bilivideo.com/media",
        "https://edge.mountaintoys.cn:8443/media",
        "https://new-cdn.partner.example.org/media",
    ] {
        assert!(policy::url(value, None).is_ok(), "{value}");
    }
    // 显式指定主机的请求保持 https + 443 + 白名单主机。
    let hosts = ["api.bilibili.com".to_string()];
    assert!(policy::url("https://api.bilibili.com/x", Some(hosts.as_slice())).is_ok());
    assert!(policy::url("https://api.bilibili.com:8443/x", Some(hosts.as_slice())).is_err());
    assert!(policy::url(
        "https://api.bilibili.com.evil.test/",
        Some(hosts.as_slice())
    )
    .is_err());
    assert!(policy::url("https://evil.test/", Some(&["evil.test".into()])).is_err());
    let mut headers = HeaderMap::new();
    headers.insert("content-range", HeaderValue::from_static("bytes 10-19/30"));
    headers.insert("retry-after", HeaderValue::from_static("5"));
    let range = policy::ByteRange { start: 10, end: 19 };
    assert_eq!(
        policy::validate_range(&headers, Some(range), Some(30)).unwrap(),
        Some(30)
    );
    assert!(policy::validate_range(&headers, Some(range), Some(31)).is_err());
    assert_eq!(policy::retry_after(&headers), Some(5000));
    headers.insert(
        "retry-after",
        HeaderValue::from_static("Wed, 21 Oct 2015 07:28:00 GMT"),
    );
    assert_eq!(policy::retry_after(&headers), Some(0));
    headers.insert("set-cookie", HeaderValue::from_static("SESSDATA=fixture"));
    assert!(!policy::headers_text(206, &headers, false).contains("fixture"));
    assert!(policy::headers_text(206, &headers, true).contains("fixture"));
    assert!(policy::content_range("bytes 30-40/30").is_none());
}

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("http-smoke-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn serve(start: usize, pause: bool, wrong_range: bool) -> (String, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let thread = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut request = [0; 4096];
        let _ = socket.read(&mut request);
        let data: Vec<u8> = (start..65536).map(|n| (n % 251) as u8).collect();
        let header = format!("HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-65535/65536\r\nConnection: close\r\n\r\n",
            data.len(), if wrong_range { start + 1 } else { start });
        if socket.write_all(header.as_bytes()).is_err() {
            return;
        }
        if pause {
            if socket.write_all(&data[..1024]).is_err() {
                return;
            }
            thread::sleep(Duration::from_millis(150));
            let _ = socket.write_all(&data[1024..]);
        } else {
            let _ = socket.write_all(&data);
        }
    });
    (format!("http://{address}/fixture"), thread)
}

fn request(start: u64) -> DownloadRequest {
    DownloadRequest {
        url: String::new(),
        output_filename: "chunk.part".into(),
        headers_filename: "chunk.headers".into(),
        cwd: String::new(),
        referer: String::new(),
        range: Some(policy::ByteRange { start, end: 65535 }),
        max_bytes: 65536 - start,
        expected_resource_bytes: Some(65536),
        max_time_seconds: None,
        single_attempt: Some(true),
    }
}

#[tokio::test]
async fn pause_keeps_valid_prefix_and_resume_is_byte_exact() {
    let fixture = Fixture::new();
    let jobs = Jobs::default();
    let id = jobs.reserve().unwrap();
    let job = jobs.start(&id).unwrap();
    let client = Client::builder().no_proxy().build().unwrap();
    let (url, server) = serve(0, true, false);
    let response = client.get(url).send().await.unwrap();
    let output = fixture.0.join("chunk.part");
    let headers = fixture.0.join("chunk.headers");
    let cancel = async {
        tokio::time::sleep(Duration::from_millis(30)).await;
        jobs.cancel(&id);
    };
    let options = request(0);
    let (result, _) = tokio::join!(
        stream::download(&job, response, &options, &output, &headers, |_| {}),
        cancel
    );
    assert_eq!(result.unwrap_err().code, "CANCELLED");
    let prefix = std::fs::read(&output).unwrap();
    assert_eq!(prefix.len(), 1024);
    server.join().unwrap();
    assert_eq!(
        std::fs::metadata(&output).unwrap().len(),
        1024,
        "取消返回后不能继续写盘"
    );
    let next_id = jobs.reserve().unwrap();
    let next_job = jobs.start(&next_id).unwrap();
    let (url, server) = serve(prefix.len(), false, false);
    let response = client.get(url).send().await.unwrap();
    let tail = fixture.0.join("chunk.tail");
    let options = request(prefix.len() as u64);
    stream::download(
        &next_job,
        response,
        &options,
        &tail,
        &fixture.0.join("tail.headers"),
        |_| {},
    )
    .await
    .unwrap();
    let combined: Vec<u8> = prefix
        .into_iter()
        .chain(std::fs::read(tail).unwrap())
        .collect();
    assert_eq!(
        combined,
        (0..65536).map(|n| (n % 251) as u8).collect::<Vec<_>>()
    );
    server.join().unwrap();
}

#[tokio::test]
async fn invalid_range_does_not_replace_existing_prefix() {
    let fixture = Fixture::new();
    let jobs = Jobs::default();
    let id = jobs.reserve().unwrap();
    let job = jobs.start(&id).unwrap();
    let (url, server) = serve(0, false, true);
    let response = Client::builder()
        .no_proxy()
        .build()
        .unwrap()
        .get(url)
        .send()
        .await
        .unwrap();
    let output = fixture.0.join("chunk.part");
    std::fs::write(&output, b"valid-prefix").unwrap();
    assert!(stream::download(
        &job,
        response,
        &request(0),
        &output,
        &fixture.0.join("headers"),
        |_| {}
    )
    .await
    .is_err());
    assert_eq!(std::fs::read(output).unwrap(), b"valid-prefix");
    server.join().unwrap();
}
