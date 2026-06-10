use std::thread;
use std::time::Duration;

const MAX_RETRIES: u32 = 3;
const RETRY_DELAY: u64 = 3;

/// 搜索 DuckDuckGo 并返回结果摘要
pub fn web_duckduckgo(query: &str) -> Result<String, String> {
    let mut last_err = String::new();

    for attempt in 1..=MAX_RETRIES {
        if attempt > 1 {
            thread::sleep(Duration::from_secs(RETRY_DELAY));
        }

        match try_search(query) {
            Ok(r) => return Ok(r),
            Err(e) => {
                last_err = format!("第{}/{}次搜索失败: {}", attempt, MAX_RETRIES, e);
            }
        }
    }

    Err(last_err)
}

fn try_search(query: &str) -> Result<String, String> {
    let encoded: String = query.chars()
        .flat_map(|c| {
            let mut buf = [0u8; 4];
            let s = c.encode_utf8(&mut buf);
            s.bytes().map(|b| format!("%{:02X}", b)).collect::<Vec<_>>()
        })
        .collect();

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("创建客户端失败: {}", e))?;

    // 先试 Instant Answer API
    let api_url = format!("https://api.duckduckgo.com/?q={}&format=json&no_html=1&skip_disambig=1", encoded);
    let resp = client.get(&api_url)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        .send()
        .map_err(|e| format!("请求失败: {}", e))?;

    let body = resp.text().map_err(|e| format!("读取响应失败: {}", e))?;
    let json: serde_json::Value = serde_json::from_str(&body)
        .map_err(|e| format!("JSON解析失败: {}", e))?;

    let mut result = String::new();
    result.push_str(&format!("搜索: {}\n\n", query));

    // 摘要
    if let Some(ab) = json["AbstractText"].as_str() {
        if !ab.is_empty() {
            result.push_str(&format!("📖 摘要: {}\n", ab));
            if let Some(url) = json["AbstractURL"].as_str() {
                if !url.is_empty() {
                    result.push_str(&format!("🔗 来源: {}\n", url));
                }
            }
            result.push('\n');
            return Ok(result);
        }
    }

    // 相关结果
    if let Some(topics) = json["RelatedTopics"].as_array() {
        for t in topics {
            if let Some(text) = t["Text"].as_str() {
                let first_url = t["FirstURL"].as_str().unwrap_or("");
                result.push_str(&format!("🔹 {}\n  {}\n", text, first_url));
            }
            // 子话题
            if let Some(subs) = t["Topics"].as_array() {
                for s in subs {
                    if let Some(text) = s["Text"].as_str() {
                        let u = s["FirstURL"].as_str().unwrap_or("");
                        result.push_str(&format!("  ▫️ {}\n  {}\n", text, u));
                    }
                }
            }
        }
    }

    if !result.trim().is_empty() {
        return Ok(result);
    }

    // Instant Answer 无结果，退到 HTML 搜索
    result.push_str("(从网页搜索获取)\n");
    let lite_url = format!("https://lite.duckduckgo.com/lite/?q={}", encoded);
    let lite_resp = client.get(&lite_url)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        .send()
        .map_err(|e| format!("HTML搜索失败: {}", e))?;

    let html = lite_resp.text().map_err(|e| format!("读取HTML失败: {}", e))?;

    // 提取搜索结果链接文本
    let mut found = false;
    for line in html.lines() {
        let t = line.trim();
        if t.contains("result-link") || t.contains("result-snippet") || t.contains("result--link") {
            // 简单提取可见文本
            let clean = t.replace("<b>", "").replace("</b>", "")
                .replace("<a ", " ").replace("</a>", " ")
                .replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
                .replace("&quot;", "\"").replace("&#39;", "'");
            // 去掉 HTML 标签
            let text = strip_html_tags(&clean);
            if !text.is_empty() {
                result.push_str(&format!("  {}\n", text));
                found = true;
            }
        }
    }

    if !found {
        // 实在解析不了就返回原始内容前 800 字
        let plain = strip_html_tags(&html);
        let preview: String = plain.chars().take(800).collect();
        result.push_str(&format!("(搜索结果):\n{}\n", preview));
    }

    Ok(result)
}

/// 根据名称和参数调度工具
pub fn dispatch_web_tool(name: &str, args: &serde_json::Value) -> Result<String, String> {
    match name {
        "web_duckduckgo" => {
            let query = args["query"].as_str()
                .ok_or_else(|| "缺少参数: query".to_string())?;
            web_duckduckgo(query)
        }
        "web_fetch" => {
            let url = args["url"].as_str()
                .ok_or_else(|| "缺少参数: url".to_string())?;
            web_fetch(url)
        }
        _ => Err(format!("未知 Web 工具: {}", name))
    }
}

/// 获取网页内容
pub fn web_fetch(url: &str) -> Result<String, String> {
    let mut last_err = String::new();

    for attempt in 1..=MAX_RETRIES {
        if attempt > 1 {
            thread::sleep(Duration::from_secs(RETRY_DELAY));
        }

        match try_fetch(url) {
            Ok(r) => return Ok(r),
            Err(e) => {
                last_err = format!("第{}/{}次抓取失败: {}", attempt, MAX_RETRIES, e);
            }
        }
    }

    Err(last_err)
}

fn try_fetch(url: &str) -> Result<String, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("创建客户端失败: {}", e))?;

    let resp = client.get(url)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        .send()
        .map_err(|e| format!("请求失败: {}", e))?;

    let content_type = resp.headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    let bytes = resp.bytes().map_err(|e| format!("读取响应失败: {}", e))?;

    if content_type.contains("text/html") || content_type.contains("text/plain") || content_type.contains("application/json") {
        let text = String::from_utf8_lossy(&bytes).to_string();
        let clean = strip_html_tags(&text);
        // 截断到 3000 字符
        let preview: String = clean.chars().take(3000).collect();
        Ok(format!("{} (共{}字，显示前3000字)\n---\n{}",
            url, clean.chars().count(), preview))
    } else {
        // 非文本内容只返回基本信息
        Ok(format!("{} - 非文本内容 (Content-Type: {})，大小: {} bytes", url, content_type, bytes.len()))
    }
}

/// 简单去除 HTML 标签
fn strip_html_tags(s: &str) -> String {
    let mut result = String::new();
    let mut in_tag = false;
    let mut in_entity = false;
    let mut entity_buf = String::new();

    for c in s.chars() {
        if in_tag {
            if c == '>' {
                in_tag = false;
            }
        } else if c == '<' {
            in_tag = true;
        } else if c == '&' {
            in_entity = true;
            entity_buf.clear();
        } else if in_entity {
            if c == ';' {
                let decoded = match entity_buf.as_str() {
                    "amp" => "&",
                    "lt" => "<",
                    "gt" => ">",
                    "quot" => "\"",
                    "#39" => "'",
                    "nbsp" => " ",
                    _ => "",
                };
                result.push_str(decoded);
                in_entity = false;
            } else {
                entity_buf.push(c);
            }
        } else {
            result.push(c);
        }
    }

    // 压缩空白
    let mut out = String::new();
    let mut prev_space = false;
    for c in result.chars() {
        if c.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(c);
            prev_space = false;
        }
    }

    out.trim().to_string()
}
