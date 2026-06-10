use std::fs;
use std::path::Path;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use serde_json::Value;

/// 读取文件内容
pub fn read_file(path: &str) -> Result<String, String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err(format!("文件不存在: {}", path));
    }
    if !p.is_file() {
        return Err(format!("路径不是文件: {}", path));
    }
    fs::read_to_string(p)
        .map_err(|e| format!("读取文件失败 [{}]: {}", path, e))
}

/// 写入文件内容（不存在则创建，存在则覆盖）
pub fn write_file(path: &str, content: &str) -> Result<(), String> {
    let p = Path::new(path);

    // 如果文件已存在且是目录，报错
    if p.exists() && p.is_dir() {
        return Err(format!("路径是一个目录，无法写入: {}", path));
    }

    // 确保父目录存在
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建父目录失败 [{}]: {}", parent.display(), e))?;
    }

    fs::write(p, content)
        .map_err(|e| format!("写入文件失败 [{}]: {}", path, e))
}

/// 创建新文件（如果文件已存在则报错）
pub fn create_file(path: &str, content: Option<&str>) -> Result<(), String> {
    let p = Path::new(path);

    if p.exists() {
        return Err(format!("文件已存在，无法创建: {}", path));
    }

    // 确保父目录存在
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建父目录失败 [{}]: {}", parent.display(), e))?;
    }

    let data = content.unwrap_or("");
    fs::write(p, data)
        .map_err(|e| format!("创建文件失败 [{}]: {}", path, e))
}

/// 编辑已有文件内容（文件必须存在）
pub fn edit_file(path: &str, content: &str) -> Result<(), String> {
    let p = Path::new(path);

    if !p.exists() {
        return Err(format!("文件不存在，无法编辑: {}", path));
    }
    if p.is_dir() {
        return Err(format!("路径是目录，不是文件: {}", path));
    }

    fs::write(p, content)
        .map_err(|e| format!("编辑文件失败 [{}]: {}", path, e))?;
    Ok(())
}

/// 运行系统命令（Windows CMD）
pub fn run_command(command: &str) -> Result<String, String> {
    let output = Command::new("cmd")
        .args(["/c", command])
        .output()
        .map_err(|e| format!("命令执行失败: {}", e))?;

    let mut result = String::new();

    if !output.stdout.is_empty() {
        result += &String::from_utf8_lossy(&output.stdout);
    }
    if !output.stderr.is_empty() {
        if !result.is_empty() {
            result.push('\n');
        }
        result += &String::from_utf8_lossy(&output.stderr);
    }

    if result.is_empty() {
        result = format!("命令执行成功（无输出）: {}", command);
    }

    Ok(result.trim().to_string())
}

/// 获取当前系统时间
pub fn get_current_time() -> Result<String, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| format!("获取系统时间失败: {}", e))?;

    let secs = now.as_secs();
    // 计算本地时间（UTC+8）
    let local_secs = secs + 8 * 3600;
    let days = local_secs / 86400;
    let time_secs = local_secs % 86400;
    let hours = time_secs / 3600;
    let minutes = (time_secs % 3600) / 60;
    let seconds = time_secs % 60;

    // 计算日期（从 1970-01-01 开始）
    let mut y = 1970i64;
    let mut d = days as i64;
    loop {
        let days_in_year = if is_leap(y) { 366 } else { 365 };
        if d < days_in_year { break; }
        d -= days_in_year;
        y += 1;
    }
    let month_days = if is_leap(y) {
        [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    } else {
        [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    };
    let mut m = 0usize;
    for (i, &md) in month_days.iter().enumerate() {
        if d < md as i64 { m = i + 1; break; }
        d -= md as i64;
    }
    let day = d + 1;

    Ok(format!(
        "{}年{:02}月{:02}日 {:02}:{:02}:{:02} (UTC+8, 中国标准时间)",
        y, m, day, hours, minutes, seconds
    ))
}

fn is_leap(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0)
}

/// 休眠指定毫秒数
pub fn sleep_ms(ms: u64) -> Result<String, String> {
    let ms = ms.min(30000); // 最多 30 秒
    std::thread::sleep(std::time::Duration::from_millis(ms));
    Ok(format!("已等待 {}ms", ms))
}

/// 列出目录内容
fn list_directory(path: &str, recursive: bool, filter: &str) -> Result<String, String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err(format!("路径不存在: {}", path));
    }
    if !p.is_dir() {
        return Err(format!("路径不是目录: {}", path));
    }

    let mut entries = Vec::new();
    collect_entries(p, &mut entries, recursive, filter, 0)?;

    Ok(if entries.is_empty() {
        format!("（空目录）: {}", path)
    } else {
        entries.join("\n")
    })
}

fn collect_entries(
    dir: &Path,
    result: &mut Vec<String>,
    recursive: bool,
    filter: &str,
    depth: usize,
) -> Result<(), String> {
    let read = fs::read_dir(dir)
        .map_err(|e| format!("读取目录失败 [{}]: {}", dir.display(), e))?;

    for entry in read {
        let entry = entry.map_err(|e| format!("读取目录条目失败: {}", e))?;
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();

        // 过滤
        if !filter.is_empty() {
            if let Some(_name_lower) = name.to_lowercase().strip_suffix(&filter.to_lowercase()) {
                // suffix match
            } else if !name.to_lowercase().contains(&filter.to_lowercase()) {
                // 不过滤目录（递归遍历时仍需进入）
                if !recursive || !path.is_dir() {
                    continue;
                }
            }
        }

        let kind = if path.is_dir() { "[DIR]" } else { "[FILE]" };
        let size = if path.is_file() {
            if let Ok(meta) = path.metadata() {
                format!(" ({})", format_size(meta.len()))
            } else {
                String::new()
            }
        } else {
            String::new()
        };

        result.push(format!("{}{} {}{}", "  ".repeat(depth), kind, name, size));

        if recursive && path.is_dir() {
            collect_entries(&path, result, true, filter, depth + 1)?;
        }
    }

    // 排序：目录在前，文件在后，按名称排序
    result.sort_by(|a, b| {
        let a_is_dir = a.contains("[DIR]");
        let b_is_dir = b.contains("[DIR]");
        if a_is_dir != b_is_dir {
            return if a_is_dir { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater };
        }
        a.to_lowercase().cmp(&b.to_lowercase())
    });

    Ok(())
}

fn format_size(bytes: u64) -> String {
    const KB: u64 = 1024;
    const MB: u64 = KB * 1024;
    const GB: u64 = MB * 1024;

    if bytes >= GB {
        format!("{:.2} GB", bytes as f64 / GB as f64)
    } else if bytes >= MB {
        format!("{:.2} MB", bytes as f64 / MB as f64)
    } else if bytes >= KB {
        format!("{:.2} KB", bytes as f64 / KB as f64)
    } else {
        format!("{} B", bytes)
    }
}

/// 移动文件或目录
fn move_item(src: &str, dest: &str) -> Result<String, String> {
    let src_path = Path::new(src);
    let dest_path = Path::new(dest);

    if !src_path.exists() {
        return Err(format!("源路径不存在: {}", src));
    }

    // 确保目标父目录存在
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建目标父目录失败 [{}]: {}", parent.display(), e))?;
    }

    // std::fs::rename 在跨文件系统时会失败，回退到 copy+delete
    if let Err(_) = fs::rename(src_path, dest_path) {
        if src_path.is_dir() {
            copy_dir_recursive(src_path, dest_path)?;
            fs::remove_dir_all(src_path)
                .map_err(|e| format!("移动后删除源目录失败: {}", e))?;
        } else {
            fs::copy(src_path, dest_path)
                .map_err(|e| format!("复制文件失败: {}", e))?;
            fs::remove_file(src_path)
                .map_err(|e| format!("复制后删除源文件失败: {}", e))?;
        }
    }

    Ok(format!("已移动: {} → {}", src, dest))
}

/// 复制文件或目录
fn copy_item(src: &str, dest: &str) -> Result<String, String> {
    let src_path = Path::new(src);
    let dest_path = Path::new(dest);

    if !src_path.exists() {
        return Err(format!("源路径不存在: {}", src));
    }

    // 确保目标父目录存在
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建目标父目录失败 [{}]: {}", parent.display(), e))?;
    }

    if src_path.is_dir() {
        copy_dir_recursive(src_path, dest_path)?;
        Ok(format!("已复制目录: {} → {}", src, dest))
    } else {
        fs::copy(src_path, dest_path)
            .map_err(|e| format!("复制文件失败: {}", e))?;
        Ok(format!("已复制文件: {} → {}", src, dest))
    }
}

fn copy_dir_recursive(src: &Path, dest: &Path) -> Result<(), String> {
    fs::create_dir_all(dest)
        .map_err(|e| format!("创建目标目录失败 [{}]: {}", dest.display(), e))?;

    for entry in fs::read_dir(src).map_err(|e| format!("读取源目录失败: {}", e))? {
        let entry = entry.map_err(|e| format!("读取目录条目失败: {}", e))?;
        let entry_type = entry.file_type().map_err(|e| format!("获取文件类型失败: {}", e))?;
        let src_path = entry.path();
        let dest_path = dest.join(entry.file_name());

        if entry_type.is_dir() {
            copy_dir_recursive(&src_path, &dest_path)?;
        } else {
            fs::copy(&src_path, &dest_path)
                .map_err(|e| format!("复制文件 [{}] 失败: {}", src_path.display(), e))?;
        }
    }
    Ok(())
}

/// 删除文件或目录
fn delete_item(path: &str, recursive: bool) -> Result<String, String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err(format!("路径不存在: {}", path));
    }

    if p.is_dir() {
        if recursive {
            fs::remove_dir_all(p)
                .map_err(|e| format!("删除目录失败 [{}]: {}", path, e))?;
            Ok(format!("已删除目录（递归）: {}", path))
        } else {
            // 尝试删除空目录
            fs::remove_dir(p)
                .map_err(|e| format!("删除目录失败（非空目录需 recursive=true）: {}", e))?;
            Ok(format!("已删除空目录: {}", path))
        }
    } else {
        fs::remove_file(p)
            .map_err(|e| format!("删除文件失败 [{}]: {}", path, e))?;
        Ok(format!("已删除文件: {}", path))
    }
}

/// 读取剪贴板文本
fn get_clipboard_content() -> Result<String, String> {
    let mut cb = arboard::Clipboard::new()
        .map_err(|e| format!("无法打开剪贴板: {}", e))?;
    cb.get_text()
        .map_err(|e| format!("读取剪贴板失败: {}", e))
}

/// 写入剪贴板文本
fn set_clipboard_content(text: &str) -> Result<String, String> {
    let mut cb = arboard::Clipboard::new()
        .map_err(|e| format!("无法打开剪贴板: {}", e))?;
    cb.set_text(text)
        .map_err(|e| format!("写入剪贴板失败: {}", e))?;
    Ok("已复制到剪贴板".to_string())
}

/// 发送系统通知
fn send_notification(title: &str, message: &str) -> Result<String, String> {
    notify_rust::Notification::new()
        .summary(title)
        .body(message)
        .appname("Soul-Agent")
        .icon("")
        .timeout(notify_rust::Timeout::Milliseconds(5000))
        .show()
        .map_err(|e| format!("发送通知失败: {}", e))?;
    Ok("通知已发送".to_string())
}

/// 根据 JSON 参数调度工具调用
pub fn dispatch_system_tool(name: &str, args: &Value) -> Result<String, String> {
    match name {
        "read_file" => {
            let path = args["path"].as_str()
                .ok_or_else(|| "缺少参数: path".to_string())?;
            read_file(path)
        }
        "write_file" => {
            let path = args["path"].as_str()
                .ok_or_else(|| "缺少参数: path".to_string())?;
            let content = args["content"].as_str()
                .ok_or_else(|| "缺少参数: content".to_string())?;
            write_file(path, content)?;
            Ok(format!("文件写入成功: {}", path))
        }
        "create_file" => {
            let path = args["path"].as_str()
                .ok_or_else(|| "缺少参数: path".to_string())?;
            let content = args.get("content").and_then(|c| c.as_str());
            create_file(path, content)?;
            Ok(format!("文件创建成功: {}", path))
        }
        "edit_file" => {
            let path = args["path"].as_str()
                .ok_or_else(|| "缺少参数: path".to_string())?;
            let content = args["content"].as_str()
                .ok_or_else(|| "缺少参数: content".to_string())?;
            edit_file(path, content)?;
            Ok(format!("文件编辑成功: {}", path))
        }
        "run_command" => {
            let command = args["command"].as_str()
                .ok_or_else(|| "缺少参数: command".to_string())?;
            run_command(command)
        }
        "get_current_time" => {
            get_current_time()
        }
        "sleep" => {
            let ms = args["ms"].as_u64().unwrap_or(1000);
            sleep_ms(ms)
        }
        "list_directory" => {
            let path = args["path"].as_str()
                .ok_or_else(|| "缺少参数: path".to_string())?;
            let recursive = args.get("recursive").and_then(|v| v.as_bool()).unwrap_or(false);
            let filter = args.get("filter").and_then(|v| v.as_str()).unwrap_or("");
            list_directory(path, recursive, filter)
        }
        "move_file" => {
            let src = args["src"].as_str()
                .ok_or_else(|| "缺少参数: src".to_string())?;
            let dest = args["dest"].as_str()
                .ok_or_else(|| "缺少参数: dest".to_string())?;
            move_item(src, dest)
        }
        "copy_file" => {
            let src = args["src"].as_str()
                .ok_or_else(|| "缺少参数: src".to_string())?;
            let dest = args["dest"].as_str()
                .ok_or_else(|| "缺少参数: dest".to_string())?;
            copy_item(src, dest)
        }
        "delete_file" => {
            let path = args["path"].as_str()
                .ok_or_else(|| "缺少参数: path".to_string())?;
            let recursive = args.get("recursive").and_then(|v| v.as_bool()).unwrap_or(false);
            delete_item(path, recursive)
        }
        "get_clipboard" => {
            get_clipboard_content()
        }
        "set_clipboard" => {
            let text = args["text"].as_str()
                .ok_or_else(|| "缺少参数: text".to_string())?;
            set_clipboard_content(text)
        }
        "notify" => {
            let title = args["title"].as_str()
                .ok_or_else(|| "缺少参数: title".to_string())?;
            let message = args["message"].as_str()
                .ok_or_else(|| "缺少参数: message".to_string())?;
            send_notification(title, message)
        }
        _ => Err(format!("未知系统工具: {}", name))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn test_create_and_read_file() {
        let test_path = "E:\\Soul\\src-tauri\\target\\_test_tool_file.txt";
        let content = "Hello, 测试内容!";

        // 清理
        let _ = fs::remove_file(test_path);

        // 创建文件
        assert!(create_file(test_path, Some(content)).is_ok());

        // 读取文件
        let result = read_file(test_path);
        assert!(result.is_ok());
        assert_eq!(result.unwrap(), content);

        // 重复创建应失败
        assert!(create_file(test_path, Some(content)).is_err());

        // 写入（覆盖）
        assert!(write_file(test_path, "覆盖内容").is_ok());

        // 清理
        let _ = fs::remove_file(test_path);
    }
}
