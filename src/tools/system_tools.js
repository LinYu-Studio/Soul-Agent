// System_Tools 工具集 - 文件系统操作
// 定义：工具元数据（名称、描述、参数 schema）
// 分派：通过 Tauri invoke 调用 Rust 后端执行

const SYSTEM_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'read_file',
            description: '读取文件内容。用户要求查看/读取文件时调用',
            parameters: {
                type: 'object',
                properties: {
                    path: {
                        type: 'string',
                        description: '文件绝对路径，如 C:\\xxx.txt'
                    }
                },
                required: ['path']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'write_file',
            description: '创建新文件或覆盖已有文件。用户要求创建/写入文件时调用',
            parameters: {
                type: 'object',
                properties: {
                    path: {
                        type: 'string',
                        description: '文件绝对路径，如 C:\\xxx.txt'
                    },
                    content: {
                        type: 'string',
                        description: '完整的文件内容（必须是可直接运行的成品代码，不是描述文字）'
                    }
                },
                required: ['path', 'content']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'edit_file',
            description: '编辑已有文件。用户要求修改/更新已有文件时调用。必须先调 read_file 获取当前内容',
            parameters: {
                type: 'object',
                properties: {
                    path: {
                        type: 'string',
                        description: '文件绝对路径'
                    },
                    content: {
                        type: 'string',
                        description: '修改后的完整文件内容'
                    }
                },
                required: ['path', 'content']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'run_command',
            description: '执行 CMD 系统命令。需要运行命令时调用（如 ping、dir、python、npm 等）。执行前会有确认弹窗',
            parameters: {
                type: 'object',
                properties: {
                    command: {
                        type: 'string',
                        description: '要运行的 CMD 命令及参数，如 ping -n 4 baidu.com'
                    }
                },
                required: ['command']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'get_current_time',
            description: '获取当前系统时间（日期、时间、时区）。用户询问时间/日期时调用',
            parameters: {
                type: 'object',
                properties: {}
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'sleep',
            description: '让程序暂停指定的毫秒数。当操作无响应或需要等待时调用',
            parameters: {
                type: 'object',
                properties: {
                    ms: {
                        type: 'integer',
                        description: '等待毫秒数，范围 100-30000'
                    }
                },
                required: ['ms']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'list_directory',
            description: '列出目录下的文件和子文件夹。用户需要浏览/查看目录结构时调用',
            parameters: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: '目录绝对路径，如 C:\\my-project' },
                    recursive: { type: 'boolean', description: '是否递归列出所有子目录，默认 false' },
                    filter: { type: 'string', description: '文件名过滤关键字（不区分大小写），默认不过滤' }
                },
                required: ['path']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'move_file',
            description: '移动文件或目录到目标位置。跨盘符时使用复制+删除',
            parameters: {
                type: 'object',
                properties: {
                    src: { type: 'string', description: '源路径' },
                    dest: { type: 'string', description: '目标路径' }
                },
                required: ['src', 'dest']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'copy_file',
            description: '复制文件或目录到目标位置（目录递归复制）',
            parameters: {
                type: 'object',
                properties: {
                    src: { type: 'string', description: '源路径' },
                    dest: { type: 'string', description: '目标路径' }
                },
                required: ['src', 'dest']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'delete_file',
            description: '删除文件或空目录。删除非空目录需 recursive=true',
            parameters: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: '要删除的文件/目录绝对路径' },
                    recursive: { type: 'boolean', description: '是否递归删除目录（含子文件），默认 false' }
                },
                required: ['path']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'get_clipboard',
            description: '读取系统剪贴板中的文本内容',
            parameters: {
                type: 'object',
                properties: {}
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'set_clipboard',
            description: '将文本写入系统剪贴板，方便用户粘贴',
            parameters: {
                type: 'object',
                properties: {
                    text: { type: 'string', description: '要复制到剪贴板的文本' }
                },
                required: ['text']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'notify',
            description: '发送 Windows 系统通知弹窗。异步任务完成时通知用户（如 git clone 完毕、文件操作完成）',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: '通知标题，简短概括' },
                    message: { type: 'string', description: '通知正文，详细描述' }
                },
                required: ['title', 'message']
            }
        }
    }
];

/**
 * 执行 System_Tools 中的工具
 * @param {string} name - 工具名称
 * @param {object} args - 工具参数
 * @returns {Promise<string>} 工具执行结果
 */
async function executeSystemTool(name, args) {
    return await window.__TAURI__.core.invoke('execute_tool', {
        name: name,
        args: args
    });
}

// 工具系统提示词（告知 AI 如何使用工具）
const TOOL_SYSTEM_PROMPT = `你有大量工具可用，勤用工具，不要用文字假装执行。
自主判断何时使用工具，无需等待用户批准（run_command 除外）。

可用工具：
系统: read_file, write_file, edit_file, run_command, get_current_time, sleep(ms),
      list_directory(path), move_file(src,dest), copy_file(src,dest), delete_file(path),
      get_clipboard, set_clipboard(text), notify(title,message)
网络: web_duckduckgo(query), web_fetch(url)
Git:  git_clone, git_init, git_status, git_add_commit(msg), git_push,
      git_pull, git_diff, git_log(n), git_branch, git_checkout(branch)

规则：
1. 判定需要时就调用工具，不用问用户"是否允许"。
2. run_command 涉及系统命令，执行前会弹窗让你确认，命令本身会自动执行。
3. 文件路径用 C:\\xxx。ping 用 ping -n 4 域名。`;
