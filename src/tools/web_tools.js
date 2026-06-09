// Web 工具集 - 搜索和抓取网页内容
// 定义：工具元数据（名称、描述、参数 schema）
// 分派：通过 Tauri invoke 调用 Rust 后端执行

const WEB_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'web_duckduckgo',
            description: '搜索 DuckDuckGo 获取网络信息。用户问实时信息、新闻、搜索内容时调用',
            parameters: {
                type: 'object',
                properties: {
                    query: {
                        type: 'string',
                        description: '搜索关键词'
                    }
                },
                required: ['query']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'web_fetch',
            description: '获取指定网页的文本内容。用户需要查看特定网页内容时调用',
            parameters: {
                type: 'object',
                properties: {
                    url: {
                        type: 'string',
                        description: '网页完整 URL，如 https://example.com/page'
                    }
                },
                required: ['url']
            }
        }
    }
];

/**
 * 执行 Web 工具集中的工具
 * @param {string} name - 工具名称
 * @param {object} args - 工具参数
 * @returns {Promise<string>} 工具执行结果
 */
async function executeWebTool(name, args) {
    return await window.__TAURI__.core.invoke('execute_tool', {
        name: name,
        args: args
    });
}
