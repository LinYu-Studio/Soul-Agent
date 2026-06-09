// Git 工具集 - 常用 Git 操作
// 定义：工具元数据（名称、描述、参数 schema）
// 分派：通过 Tauri invoke 调用 Rust 后端执行

const GIT_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'git_clone',
            description: '克隆远程仓库到本地',
            parameters: {
                type: 'object',
                properties: {
                    url: { type: 'string', description: '仓库 URL，如 https://github.com/user/repo.git' }
                },
                required: ['url']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'git_init',
            description: '在当前目录或指定路径初始化新的 Git 仓库',
            parameters: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: '仓库路径，如 C:\\my-project' }
                },
                required: ['path']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'git_status',
            description: '查看当前仓库状态（修改、暂存、未跟踪文件）',
            parameters: {
                type: 'object',
                properties: {}
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'git_add_commit',
            description: '暂存所有变更并提交（git add -A + git commit）',
            parameters: {
                type: 'object',
                properties: {
                    message: { type: 'string', description: '提交信息' }
                },
                required: ['message']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'git_push',
            description: '推送本地提交到远程仓库',
            parameters: {
                type: 'object',
                properties: {}
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'git_pull',
            description: '拉取远程仓库最新变更',
            parameters: {
                type: 'object',
                properties: {}
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'git_diff',
            description: '查看未暂存的变更内容（diff）',
            parameters: {
                type: 'object',
                properties: {}
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'git_log',
            description: '查看提交历史',
            parameters: {
                type: 'object',
                properties: {
                    lines: { type: 'integer', description: '显示条数，默认 10' }
                }
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'git_branch',
            description: '查看本地分支列表（当前分支带 * 标记）',
            parameters: {
                type: 'object',
                properties: {}
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'git_checkout',
            description: '切换到指定分支',
            parameters: {
                type: 'object',
                properties: {
                    branch: { type: 'string', description: '分支名称' }
                },
                required: ['branch']
            }
        }
    }
];

/**
 * 执行 Git 工具集中的工具
 * @param {string} name - 工具名称
 * @param {object} args - 工具参数
 * @returns {Promise<string>} 工具执行结果
 */
async function executeGitTool(name, args) {
    return await window.__TAURI__.core.invoke('execute_tool', {
        name: name,
        args: args
    });
}
