pub mod system_tools;
pub mod web_tools;
pub mod git_tools;

use serde_json::Value;
use std::thread;
use std::time::Duration;

/// System_Tools 和 Git 工具执行后等待 500ms（防止命令延迟）
fn with_delay(result: Result<String, String>) -> Result<String, String> {
    thread::sleep(Duration::from_millis(500));
    result
}

/// 通用工具执行入口（Tauri 命令）
/// 接收工具名称和 JSON 参数，分派到对应的工具实现
#[tauri::command]
pub fn execute_tool(name: String, args: Value) -> Result<String, String> {
    match name.as_str() {
        // System_Tools 工具集
        "read_file" | "write_file" | "create_file" | "edit_file" | "run_command" | "get_current_time" | "sleep" | "list_directory" | "move_file" | "copy_file" | "delete_file" | "get_clipboard" | "set_clipboard" | "notify" => {
            with_delay(system_tools::dispatch_system_tool(&name, &args))
        }
        // Web 工具集（已有重试逻辑，不加延迟）
        "web_duckduckgo" | "web_fetch" => {
            web_tools::dispatch_web_tool(&name, &args)
        }
        // Git 工具集
        "git_clone" | "git_init" | "git_status" | "git_add_commit" | "git_push"
        | "git_pull" | "git_diff" | "git_log" | "git_branch" | "git_checkout" => {
            with_delay(git_tools::dispatch_git_tool(&name, &args))
        }
        _ => Err(format!("未知工具: {}", name))
    }
}
