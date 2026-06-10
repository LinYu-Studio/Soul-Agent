// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;
use tauri::Emitter;
use reqwest::Client;
use futures_util::StreamExt;
use std::time::Duration;

mod tools;

// 流式聊天命令
#[tauri::command]
async fn chat_with_ollama_stream(
    app_handle: tauri::AppHandle,
    model: String,
    messages: Vec<serde_json::Value>,
    api_url: Option<String>,
    api_key: Option<String>,
) -> Result<(), String> {
    let client = Client::new();
    let base_url = api_url.unwrap_or_else(|| "http://localhost:11434".to_string());
    let url = format!("{}/v1/chat/completions", base_url.trim_end_matches('/'));

    let request_body = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": true
    });

    let mut request_builder = client.post(&url).json(&request_body);

    // 如果提供了 API Key，添加 Authorization header
    if let Some(ref key) = api_key {
        if !key.is_empty() {
            request_builder = request_builder.header("Authorization", format!("Bearer {}", key));
        }
    }

    let response = request_builder
        .send()
        .await
        .map_err(|e| format!("网络请求失败: {}", e))?;

    let status = response.status();
    if !status.is_success() {
        let body_text = response.text().await.unwrap_or_default();
        return Err(format!("API请求失败 (HTTP {})\n{}", status, body_text));
    }

    let mut stream = response.bytes_stream();
    let mut line_buffer = String::new();
    let mut token_buffer: Vec<String> = Vec::new();
    let mut emit_started = false;

    while let Some(chunk_result) = stream.next().await {
        let chunk = chunk_result.map_err(|e| format!("读取流失败: {}", e))?;
        let text = String::from_utf8_lossy(&chunk);

        for ch in text.chars() {
            if ch == '\n' {
                // 处理完整的一行
                if line_buffer.starts_with("data: ") {
                    let data = line_buffer[6..].trim().to_string();
                    if data == "[DONE]" {
                        break;
                    }
                    if let Ok(json) = serde_json::from_str::<serde_json::Value>(&data) {
                        if let Some(content) = json["choices"][0]["delta"]["content"].as_str() {
                            let token = content.to_string();

                            if !emit_started {
                                token_buffer.push(token);
                                if token_buffer.len() >= 50 {
                                    // 50 token 缓冲已满，开始发射
                                    for t in token_buffer.drain(..) {
                                        let _ = app_handle.emit("stream-token", &t);
                                        tokio::time::sleep(Duration::from_millis(40)).await;
                                    }
                                    emit_started = true;
                                }
                            } else {
                                let _ = app_handle.emit("stream-token", &token);
                                tokio::time::sleep(Duration::from_millis(40)).await;
                            }
                        }
                    }
                }
                line_buffer.clear();
            } else {
                line_buffer.push(ch);
            }
        }
    }

    // 流结束，发射缓冲区内剩余的 token
    if !emit_started && !token_buffer.is_empty() {
        for t in token_buffer.drain(..) {
            let _ = app_handle.emit("stream-token", &t);
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    }

    let _ = app_handle.emit("stream-end", "");
    Ok(())
}

// 获取模型列表（兼容 Ollama 和 OpenAI 格式）
#[tauri::command]
async fn get_ollama_models(api_url: Option<String>, api_key: Option<String>, auto_complete_url: Option<bool>) -> Result<Vec<String>, String> {
    let client = Client::new();
    let base_url = api_url.unwrap_or_else(|| "http://localhost:11434".to_string());
    let mut base = base_url.trim_end_matches('/').to_string();

    // 如果开启了自动补全，剥离已知的 API 路径后缀，回到 API 根地址
    let auto_complete = auto_complete_url.unwrap_or(true);
    if auto_complete {
        let known_paths = ["/v1/chat/completions", "/api/chat", "/completion", "/chat", "/v1"];
        for path in &known_paths {
            if base.ends_with(path) {
                base = base[..base.len() - path.len()].trim_end_matches('/').to_string();
                break;
            }
        }
    }

    // 先尝试 OpenAI 标准格式: GET /v1/models
    let v1_url = format!("{}/v1/models", base);
    let mut request_builder = client.get(&v1_url);

    // 如果提供了 API Key，添加 Authorization header
    if let Some(ref key) = api_key {
        if !key.is_empty() {
            request_builder = request_builder.header("Authorization", format!("Bearer {}", key));
        }
    }

    match request_builder.send().await {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                let models: Vec<String> = json["data"]
                    .as_array()
                    .unwrap_or(&vec![])
                    .iter()
                    .filter_map(|m| m["id"].as_str().map(|s| s.to_string()))
                    .collect();
                if !models.is_empty() {
                    return Ok(models);
                }
            }
        }
        Ok(resp) => {
            let status = resp.status();
            if status.as_u16() == 401 {
                // 401 可能是路径问题，继续尝试 /models（无 v1 前缀）
            } else {
                // 其他错误继续尝试
            }
        }
        _ => {}
    }

    // 再尝试 GET /models（部分实现无 /v1 前缀）
    let openai_url = format!("{}/models", base);
    match client.get(&openai_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                let models: Vec<String> = json["data"]
                    .as_array()
                    .unwrap_or(&vec![])
                    .iter()
                    .filter_map(|m| m["id"].as_str().map(|s| s.to_string()))
                    .collect();
                if !models.is_empty() {
                    return Ok(models);
                }
            }
        }
        Ok(resp) => {
            let status = resp.status();
            if status.as_u16() == 401 {
                return Err(format!("获取模型列表失败: 401 Unauthorized - 请检查API Key是否正确"));
            }
        }
        _ => {}
    }

    // 再尝试 Ollama 格式: GET /api/tags
    let ollama_url = format!("{}/api/tags", base);
    match client.get(&ollama_url).send().await {
        Ok(response) => {
            if response.status().is_success() {
                match response.json::<serde_json::Value>().await {
                    Ok(json) => {
                        let models = json["models"]
                            .as_array()
                            .unwrap_or(&vec![])
                            .iter()
                            .filter_map(|m| m["name"].as_str().map(|s| s.to_string()))
                            .collect();
                        Ok(models)
                    }
                    Err(e) => Err(format!("解析模型列表失败: {}", e))
                }
            } else {
                Err(format!("获取模型列表失败: {}", response.status()))
            }
        }
        Err(e) => Err(format!("请求失败: {}", e))
    }
}

// 窗口控制
#[tauri::command]
async fn minimize_window(handle: tauri::AppHandle) {
    if let Some(window) = handle.get_webview_window("main") {
        let _ = window.minimize();
    }
}

#[tauri::command]
async fn maximize_window(handle: tauri::AppHandle) {
    if let Some(window) = handle.get_webview_window("main") {
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
        } else {
            let _ = window.maximize();
        }
    }
}

#[tauri::command]
async fn close_window(handle: tauri::AppHandle) {
    if let Some(window) = handle.get_webview_window("main") {
        let _ = window.close();
    }
}

// 非流式聊天命令（用于总结等后台调用）
#[tauri::command]
async fn chat_non_streaming(
    model: String,
    messages: Vec<serde_json::Value>,
    api_url: Option<String>,
    api_key: Option<String>,
) -> Result<String, String> {
    let client = Client::new();
    let base_url = api_url.unwrap_or_else(|| "http://localhost:11434".to_string());
    let url = format!("{}/v1/chat/completions", base_url.trim_end_matches('/'));

    let request_body = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": false
    });

    let mut request_builder = client.post(&url).json(&request_body);
    if let Some(ref key) = api_key {
        if !key.is_empty() {
            request_builder = request_builder.header("Authorization", format!("Bearer {}", key));
        }
    }

    let response = request_builder.send().await.map_err(|e| format!("网络请求失败: {}", e))?;
    let status = response.status();
    if !status.is_success() {
        let body_text = response.text().await.unwrap_or_default();
        return Err(format!("API请求失败 (HTTP {})\n{}", status, body_text));
    }

    let json: serde_json::Value = response.json().await.map_err(|e| format!("解析响应失败: {}", e))?;
    let content = json["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string();
    Ok(content)
}

// 带工具支持的聊天命令（非流式，用于 Agent 循环）
#[tauri::command]
async fn chat_with_tools(
    model: String,
    messages: Vec<serde_json::Value>,
    tools: Vec<serde_json::Value>,
    force_tool: bool,
    thinking: bool,
    api_url: Option<String>,
    api_key: Option<String>,
    auto_complete_url: Option<bool>,
) -> Result<serde_json::Value, String> {
    let client = Client::new();
    let base_url = api_url.unwrap_or_else(|| "http://localhost:11434".to_string());
    let base = base_url.trim_end_matches('/').to_string();
    let auto_complete = auto_complete_url.unwrap_or(true);

    // 判断是否为 Ollama 原生端点
    let is_ollama = (base.contains("localhost") || base.contains("127.0.0.1"))
        && !base.contains("/v1/");

    // 如果 URL 已包含 API 路径后缀（如 /chat, /v1/...），直接使用不补全
    let has_path = base.ends_with("/chat")
        || base.ends_with("/v1/chat/completions")
        || base.ends_with("/api/chat")
        || base.ends_with("/completion")
        || base.ends_with("/v1");
    let url = if auto_complete && !has_path {
        if is_ollama {
            format!("{}/api/chat", base)
        } else {
            format!("{}/v1/chat/completions", base)
        }
    } else {
        base.clone()
    };

    let mut request_body = if is_ollama {
        let mut body = serde_json::json!({
            "model": model,
            "messages": messages,
            "tools": tools,
            "stream": false
        });
        if thinking {
            if let Some(obj) = body.as_object_mut() {
                obj.insert("think".to_string(), serde_json::json!(true));
            }
        }
        body
    } else {
        serde_json::json!({
            "model": model,
            "messages": messages,
            "tools": tools,
            "stream": false
        })
    };

    // 小模型强制使用工具模式，避免它假装文本界面
    if force_tool && !tools.is_empty() {
        if let Some(obj) = request_body.as_object_mut() {
            obj.insert("tool_choice".to_string(), serde_json::json!("required"));
        }
    }

    let mut request_builder = client.post(&url).json(&request_body);
    if let Some(ref key) = api_key {
        if !key.is_empty() {
            request_builder = request_builder.header("Authorization", format!("Bearer {}", key));
        }
    }

    let response = request_builder.send().await.map_err(|e| format!("网络请求失败: {}", e))?;
    let status = response.status();
    if !status.is_success() {
        let body_text = response.text().await.unwrap_or_default();
        return Err(format!("API请求失败 (HTTP {})\n{}", status, body_text));
    }

    let json: serde_json::Value = response.json().await.map_err(|e| format!("解析响应失败: {}", e))?;

    // 提取关键字段（兼容 OpenAI 和 Ollama 两种响应格式）
    let (content, mut finish_reason, mut tool_calls, thinking, usage) = if is_ollama {
        // Ollama 原生格式: { "message": { "content":..., "thinking":..., "tool_calls":... }, "done": true }
        let msg = json.get("message");
        let tc = msg.and_then(|m| m.get("tool_calls")).map(|tc| tc.clone());
        let has_tools = tc.as_ref().map(|t| t.as_array().map(|a| !a.is_empty()).unwrap_or(false)).unwrap_or(false);
        (
            msg.and_then(|m| m["content"].as_str()).unwrap_or("").to_string(),
            if has_tools { "tool_calls".to_string() } else { "stop".to_string() },
            tc,
            msg.and_then(|m| m.get("thinking"))
                .and_then(|t| t.as_str())
                .filter(|t| !t.is_empty())
                .map(|t| t.to_string()),
            json.get("usage").map(|u| u.clone())
        )
    } else {
        // OpenAI 兼容格式: { "choices": [{ "message": { "content":..., "tool_calls":... }, "finish_reason":... }] }
        let choice = json["choices"][0].clone();
        let msg = &choice["message"];
        let fr = choice["finish_reason"].as_str().unwrap_or("stop").to_string();
        (
            msg["content"].as_str().unwrap_or("").to_string(),
            fr,
            msg.get("tool_calls").map(|tc| tc.clone()),
            msg.get("thinking")
                .and_then(|t| t.as_str())
                .filter(|t| !t.is_empty())
                .map(|t| t.to_string()),
            json.get("usage").map(|u| u.clone())
        )
    };

    // 兼容旧版 function_call 格式（DeepSeek 等）
    if !is_ollama && tool_calls.is_none() && finish_reason == "function_call" {
        if let Some(fc) = json["choices"][0]["message"].get("function_call") {
            let call_id = format!("call_{}", std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos());
            let name = fc["name"].as_str().unwrap_or("");
            let args = fc["arguments"].as_str().unwrap_or("{}");
            tool_calls = Some(serde_json::json!([{
                "id": call_id,
                "type": "function",
                "function": {
                    "name": name,
                    "arguments": args
                }
            }]));
            finish_reason = "tool_calls".to_string();
        }
    }

    Ok(serde_json::json!({
        "content": content,
        "finish_reason": finish_reason,
        "tool_calls": tool_calls,
        "usage": usage,
        "thinking": thinking
    }))
}

// 原生流式 Agent 聊天命令（stream:true，实时推送 token + 返回完整响应）
#[tauri::command]
async fn chat_with_tools_stream(
    app_handle: tauri::AppHandle,
    model: String,
    messages: Vec<serde_json::Value>,
    tools: Vec<serde_json::Value>,
    force_tool: bool,
    thinking: bool,
    api_url: Option<String>,
    api_key: Option<String>,
    auto_complete_url: Option<bool>,
) -> Result<serde_json::Value, String> {
    let client = Client::new();
    let base_url = api_url.unwrap_or_else(|| "http://localhost:11434".to_string());
    let base = base_url.trim_end_matches('/').to_string();
    let auto_complete = auto_complete_url.unwrap_or(true);

    // 判断是否为 Ollama 原生端点
    let is_ollama = (base.contains("localhost") || base.contains("127.0.0.1"))
        && !base.contains("/v1/");

    // 如果 URL 已包含 API 路径后缀（如 /chat, /v1/...），直接使用不补全
    let has_path = base.ends_with("/chat")
        || base.ends_with("/v1/chat/completions")
        || base.ends_with("/api/chat")
        || base.ends_with("/completion")
        || base.ends_with("/v1");
    let url = if auto_complete && !has_path {
        if is_ollama {
            format!("{}/api/chat", base)
        } else {
            format!("{}/v1/chat/completions", base)
        }
    } else {
        base.clone()
    };

    let mut request_body = if is_ollama {
        let mut body = serde_json::json!({
            "model": model,
            "messages": messages,
            "tools": tools,
            "stream": true
        });
        if thinking {
            if let Some(obj) = body.as_object_mut() {
                obj.insert("think".to_string(), serde_json::json!(true));
            }
        }
        body
    } else {
        serde_json::json!({
            "model": model,
            "messages": messages,
            "tools": tools,
            "stream": true
        })
    };

    if force_tool && !tools.is_empty() {
        if let Some(obj) = request_body.as_object_mut() {
            obj.insert("tool_choice".to_string(), serde_json::json!("required"));
        }
    }

    let mut request_builder = client.post(&url).json(&request_body);
    if let Some(ref key) = api_key {
        if !key.is_empty() {
            request_builder = request_builder.header("Authorization", format!("Bearer {}", key));
        }
    }

    let response = request_builder.send().await.map_err(|e| format!("网络请求失败: {}", e))?;
    let status = response.status();
    if !status.is_success() {
        let body_text = response.text().await.unwrap_or_default();
        return Err(format!("API请求失败 (HTTP {})\n{}", status, body_text));
    }

    // 读取流式响应
    let mut stream = response.bytes_stream();
    let mut line_buffer = String::new();

    // 累积完整响应的相关字段（只用于普通文本流结束的情况）
    let mut full_content = String::new();
    let mut full_thinking = String::new();
    let mut finish_reason = "stop".to_string();
    let mut usage_json: Option<serde_json::Value> = None;
    let mut has_tool_call = false;

    // 已发射 token 数（用于缓冲效果）
    let mut token_buffer: Vec<String> = Vec::new();
    let mut emit_started = false;

    while let Some(chunk_result) = stream.next().await {
        let chunk = chunk_result.map_err(|e| format!("读取流失败: {}", e))?;
        let text = String::from_utf8_lossy(&chunk);

        for ch in text.chars() {
            if ch == '\n' {
                let line = line_buffer.trim().to_string();
                line_buffer.clear();
                if line.is_empty() || (!line.starts_with("data: ") && !line.starts_with('{')) {
                    continue;
                }

                let data = if line.starts_with("data: ") {
                    let d = line[6..].trim().to_string();
                    if d == "[DONE]" { continue; }
                    d
                } else {
                    line.clone()
                };

                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&data) {
                    if is_ollama {
                        // Ollama 格式
                        if let Some(content) = json["response"].as_str() {
                            if !content.is_empty() {
                                full_content.push_str(content);
                                token_buffer.push(content.to_string());
                                if token_buffer.len() >= 50 {
                                    for t in token_buffer.drain(..) {
                                        let _ = app_handle.emit("stream-token", &t);
                                        tokio::time::sleep(Duration::from_millis(40)).await;
                                    }
                                    emit_started = true;
                                }
                            }
                        }
                        // Ollama 检测工具调用
                        if let Some(_tc) = json.get("message").and_then(|m| m.get("tool_calls")) {
                            if !has_tool_call {
                                has_tool_call = true;
                                finish_reason = "tool_calls".to_string();
                            }
                        }
                        if json["done"].as_bool().unwrap_or(false) && !has_tool_call {
                            finish_reason = "stop".to_string();
                            if let Some(u) = json.get("usage") {
                                usage_json = Some(u.clone());
                            }
                        }
                    } else {
                        // OpenAI SSE 格式
                        let delta = &json["choices"][0]["delta"];

                        // thinking
                        if let Some(t) = delta.get("thinking").and_then(|t| t.as_str()) {
                            full_thinking.push_str(t);
                        }

                        // content
                        if let Some(c) = delta["content"].as_str() {
                            full_content.push_str(c);
                            token_buffer.push(c.to_string());
                            if token_buffer.len() >= 50 {
                                for t in token_buffer.drain(..) {
                                    let _ = app_handle.emit("stream-token", &t);
                                    tokio::time::sleep(Duration::from_millis(40)).await;
                                }
                                emit_started = true;
                            }
                        }

                        // 检测工具调用 → 立即降级为非流式
                        if !has_tool_call {
                            if delta.get("tool_calls").is_some() {
                                has_tool_call = true;
                                finish_reason = "tool_calls".to_string();
                                // 发送降级标记到前端
                                let _ = app_handle.emit("stream-token", "");
                                // 跳出整个流式循环
                                break;
                            }
                            if let Some(fr) = json["choices"][0]["finish_reason"].as_str() {
                                if !fr.is_empty() && fr != "tool_calls" {
                                    finish_reason = fr.to_string();
                                }
                            }
                        }

                        // usage
                        if let Some(u) = json.get("usage") {
                            usage_json = Some(u.clone());
                        }
                    }
                }
            } else {
                line_buffer.push(ch);
            }
        }
        if has_tool_call { break; }
    }

    // 流结束，发射缓冲区剩余的 token（仅在无工具调用时）
    if !has_tool_call {
        if !emit_started && !token_buffer.is_empty() {
            for t in token_buffer.drain(..) {
                let _ = app_handle.emit("stream-token", &t);
                tokio::time::sleep(Duration::from_millis(40)).await;
            }
        }
    }

    let _ = app_handle.emit("stream-end", serde_json::json!({
        "finish_reason": finish_reason
    }).to_string());

    Ok(serde_json::json!({
        "content": full_content,
        "finish_reason": finish_reason,
        "usage": usage_json,
        "thinking": if full_thinking.is_empty() { serde_json::Value::Null } else { serde_json::Value::String(full_thinking) }
    }))
}

// 总结文件管理
fn get_memory_dir(app_handle: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let data_dir = app_handle.path().app_data_dir()
        .map_err(|e| format!("获取应用数据目录失败: {}", e))?;
    let memory_dir = data_dir.join("memory");
    std::fs::create_dir_all(&memory_dir)
        .map_err(|e| format!("创建 memory 目录失败: {}", e))?;
    Ok(memory_dir)
}

#[tauri::command]
async fn write_summary_file(
    app_handle: tauri::AppHandle,
    chat_id: String,
    summary: String,
) -> Result<(), String> {
    let memory_dir = get_memory_dir(&app_handle)?;
    let file_path = memory_dir.join(format!("{}.json", chat_id));
    std::fs::write(&file_path, &summary)
        .map_err(|e| format!("写入总结文件失败: {}", e))?;
    Ok(())
}

#[tauri::command]
async fn read_summary_file(
    app_handle: tauri::AppHandle,
    chat_id: String,
) -> Result<String, String> {
    let memory_dir = get_memory_dir(&app_handle)?;
    let file_path = memory_dir.join(format!("{}.json", chat_id));

    if !file_path.exists() {
        return Ok(String::new());
    }

    std::fs::read_to_string(&file_path)
        .map_err(|e| format!("读取总结文件失败: {}", e))
}

#[tauri::command]
async fn delete_summary_file(
    app_handle: tauri::AppHandle,
    chat_id: String,
) -> Result<(), String> {
    let memory_dir = get_memory_dir(&app_handle)?;
    let file_path = memory_dir.join(format!("{}.json", chat_id));

    if file_path.exists() {
        std::fs::remove_file(&file_path)
            .map_err(|e| format!("删除总结文件失败: {}", e))?;
    }

    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            chat_with_ollama_stream,
            chat_non_streaming,
            chat_with_tools,
            chat_with_tools_stream,
            get_ollama_models,
            minimize_window,
            maximize_window,
            close_window,
            write_summary_file,
            read_summary_file,
            delete_summary_file,
            tools::execute_tool
        ])
        .setup(|app| {
            let splashscreen_window = app.get_webview_window("main").unwrap();
            splashscreen_window.set_title("Soul Agent").unwrap();
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
