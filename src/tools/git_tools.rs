use std::process::Command;

fn run_git(args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .args(args)
        .output()
        .map_err(|e| format!("Git 命令执行失败: {}", e))?;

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

    if result.trim().is_empty() {
        result = format!("git {} 执行成功（无输出）", args.join(" "));
    }

    Ok(result.trim().to_string())
}

/// git clone <url>
pub fn git_clone(url: &str) -> Result<String, String> {
    run_git(&["clone", url])
}

/// git init <path>
pub fn git_init(path: &str) -> Result<String, String> {
    run_git(&["init", path])
}

/// git status
pub fn git_status() -> Result<String, String> {
    run_git(&["status"])
}

/// git add -A && git commit -m <msg>
pub fn git_add_commit(msg: &str) -> Result<String, String> {
    let _ = run_git(&["add", "-A"])?;
    run_git(&["commit", "-m", msg])
}

/// git push
pub fn git_push() -> Result<String, String> {
    run_git(&["push"])
}

/// git pull
pub fn git_pull() -> Result<String, String> {
    run_git(&["pull"])
}

/// git diff
pub fn git_diff() -> Result<String, String> {
    run_git(&["diff"])
}

/// git log --oneline -n <lines>
pub fn git_log(lines: u32) -> Result<String, String> {
    let n = if lines == 0 { 10 } else { lines };
    run_git(&["log", "--oneline", &format!("-{}", n)])
}

/// git branch (list branches)
pub fn git_branch() -> Result<String, String> {
    run_git(&["branch"])
}

/// git checkout <branch>
pub fn git_checkout(branch: &str) -> Result<String, String> {
    run_git(&["checkout", branch])
}

/// 根据名称和参数调度
pub fn dispatch_git_tool(name: &str, args: &serde_json::Value) -> Result<String, String> {
    match name {
        "git_clone" => {
            let url = args["url"].as_str().ok_or_else(|| "缺少参数: url".to_string())?;
            git_clone(url)
        }
        "git_init" => {
            let path = args["path"].as_str().ok_or_else(|| "缺少参数: path".to_string())?;
            git_init(path)
        }
        "git_status" => git_status(),
        "git_add_commit" => {
            let msg = args["message"].as_str().ok_or_else(|| "缺少参数: message".to_string())?;
            git_add_commit(msg)
        }
        "git_push" => git_push(),
        "git_pull" => git_pull(),
        "git_diff" => git_diff(),
        "git_log" => {
            let lines = args["lines"].as_u64().unwrap_or(10) as u32;
            git_log(lines)
        }
        "git_branch" => git_branch(),
        "git_checkout" => {
            let branch = args["branch"].as_str().ok_or_else(|| "缺少参数: branch".to_string())?;
            git_checkout(branch)
        }
        _ => Err(format!("未知 Git 工具: {}", name))
    }
}
