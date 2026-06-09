// Soul Agent - 前端逻辑

// 常量
const MAX_CTX_CHARS = 2048;
const WAKE_RETRY_MAX = 10;  // 503 唤醒重试最大次数

// 上下文状态跟踪
let isProcessingMessage = false;  // 是否正在发送消息（Agent 循环中）
let ctx80Triggered = false;   // 80% 阈值是否已触发过总结（避免重复触发）

// 503 唤醒重试：解析 retry_after，显示提示，自动重试
async function invokeWithRetry(command, args, retries) {
    const maxRetries = retries || WAKE_RETRY_MAX;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            return await window.__TAURI__.core.invoke(command, args);
        } catch (e) {
            const errStr = String(e);
            // 503 唤醒错误
            const retryMatch = errStr.match(/retry_after["']?\s*[:=]\s*(\d+)/i);
            if (retryMatch && attempt < maxRetries - 1) {
                const delay = parseInt(retryMatch[1]) || 5;
                showWakeBanner(attempt + 1, delay);
                await new Promise(r => setTimeout(r, delay * 1000));
                continue;
            }
            // 连接错误（WSAECONNRESET/WSAECONNABORTED 等）
            if ((errStr.includes("connection error") || errStr.includes("10053") || errStr.includes("10054"))
                && attempt < maxRetries - 1) {
                showWakeBanner(attempt + 1, 2);
                await new Promise(r => setTimeout(r, 2000));
                continue;
            }
            throw e;  // 其他错误直接抛出
        }
    }
    throw new Error(`请求失败（已重试 ${maxRetries} 次）`);
}

// 显示"模型正在唤醒"横幅
let _wakeBanner = null;
function showWakeBanner(attempt, delay) {
    if (!_wakeBanner || !document.body.contains(_wakeBanner)) {
        _wakeBanner = document.createElement('div');
        _wakeBanner.id = 'wake-banner';
        _wakeBanner.style.cssText = `
            position: fixed; top: 0; left: 0; right: 0; z-index: 9999;
            background: linear-gradient(135deg, #1a237e, #283593);
            color: #fff; text-align: center; padding: 10px 16px;
            font-size: 13px; font-weight: 500;
            box-shadow: 0 2px 12px rgba(0,0,0,0.3);
            display: flex; align-items: center; justify-content: center; gap: 10px;
        `;
        document.body.appendChild(_wakeBanner);
    }
    _wakeBanner.innerHTML = `
        <span style="display:inline-block;width:10px;height:10px;border:2px solid #60cdff;
            border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite;"></span>
        🧠 模型正在唤醒（第 ${attempt} 次尝试，${delay}s 后重试）...
    `;
}

function hideWakeBanner() {
    if (_wakeBanner && document.body.contains(_wakeBanner)) {
        _wakeBanner.remove();
        _wakeBanner = null;
    }
}

// 计算当前对话的累计上下文使用率
function calcContextPct(includeInput) {
    const chat = chats.find(c => c.id === currentChatId);
    if (!chat) return 0;

    // 累计所有消息字符数（accTokens 或估算）
    let totalChars = 0;
    chat.messages.forEach(m => totalChars += (m.content || '').length);

    // 计入当前输入框内容
    if (includeInput) {
        const input = document.getElementById('userInput');
        if (input) totalChars += input.value.length;
    }

    if (totalChars === 0) return 0;

    const estimatedTokens = Math.round(totalChars / 2);
    return Math.min(100, Math.round((estimatedTokens / getMaxContextTokens()) * 100));
}

// 更新上下文状态栏
function updateContextStatus() {
    const chat = chats.find(c => c.id === currentChatId);
    const input = document.getElementById('userInput');
    const inputText = input ? input.value : '';

    // 始终使用统一的字符估算，计入输入框内容
    let displayPct = calcContextPct(true);
    if (displayPct === 0 && chat && chat.accTokens > 0) {
        // 有 API 累计数据时作为补充参考
        displayPct = Math.min(100, Math.round((chat.accTokens / getMaxContextTokens()) * 100));
    }

    const maxTokens = getMaxContextTokens();
    const usedK = ((displayPct / 100) * (maxTokens / 1024)).toFixed(2);
    const maxK = (maxTokens / 1024).toFixed(2);

    // 更新文本
    const ctxText = document.getElementById('ctxText');
    if (ctxText) {
        ctxText.textContent = `${displayPct}% - ${usedK}K/${maxK}K 已使用`;
    }

    // 更新圆环
    const ring = document.getElementById('ctxRingFill');
    if (ring) {
        const circumference = 2 * Math.PI * 5;
        const offset = circumference * (1 - displayPct / 100);
        ring.style.strokeDashoffset = offset;
        ring.style.stroke = displayPct >= 95 ? 'var(--danger)' :
                           displayPct >= 80 ? '#E8A040' :
                           'var(--accent)';
    }
}

// 状态管理
let currentChatId = null;
let chats = [];
let settings = {
    apiUrl: 'http://localhost:11434',
    apiKey: '',
    model: 'llama3',
    theme: 'light',
    persona: '',
    streamMode: 'native',
    contextLength: 3,
    thinkSpeed: 2,
    contentSpeed: 3,
    thinking: true,
    tools: true,
    autoCompleteUrl: true,  // 默认补全 OpenAI 端点
};

const CTX_VALUES = [4096, 8192, 16384, 32768, 65536, 131072, 262144];
const CTX_LABELS = ['4K', '8K', '16K', '32K', '64K', '128K', '256K'];
const SPEED_VALUES = [5, 10, 15, 25, 50, 100, 0];
const SPEED_LABELS = ['5', '10', '15', '25', '50', '100', '∞'];

function getMaxContextTokens() {
    const idx = settings.contextLength !== undefined ? settings.contextLength : 3;
    return CTX_VALUES[idx] || 32768;
}

function getThinkSpeed() {
    const idx = settings.thinkSpeed !== undefined ? settings.thinkSpeed : 2;
    return SPEED_VALUES[idx] || 15;
}

function getContentSpeed() {
    const idx = settings.contentSpeed !== undefined ? settings.contentSpeed : 3;
    return SPEED_VALUES[idx] || 25;
}

    // 初始化
    document.addEventListener('DOMContentLoaded', function() {
        loadSettings();
        applyTheme();
        refreshModels();
        setupThemeToggle();
        setupAutoResize();
        
        // 显示欢迎界面，不自动创建新会话
        clearChatMessages();
        addWelcomeMessage();
        
        // 初始更新状态栏
        updateContextStatus();
        
        // 上下文长度滑块
        setupSlider('ctxSlider', 'ctxSliderVal', CTX_LABELS, (v) => {
            settings.contextLength = v;
            saveSettings();
            updateContextStatus();
        });
        
        // 思考速度滑块
        setupSlider('thinkSpeed', 'thinkSpeedVal', SPEED_LABELS.map((l, i) => {
            return SPEED_VALUES[i] ? SPEED_VALUES[i] + ' Token/s' : '∞ (SSE)';
        }), (v) => {
            const speed = SPEED_VALUES[v];
            if (speed === 0 && settings.streamMode !== 'sse') {
                showAcrylicDialog('∞ 无上限模式需要切换到 SSE 流式输出才能生效，否则将瞬间输出所有内容。');
            }
            settings.thinkSpeed = v;
            saveSettings();
        });
        
        // 正文速度滑块
        setupSlider('contentSpeed', 'contentSpeedVal', SPEED_LABELS.map((l, i) => {
            return SPEED_VALUES[i] ? SPEED_VALUES[i] + ' Token/s' : '∞ (SSE)';
        }), (v) => {
            const speed = SPEED_VALUES[v];
            if (speed === 0 && settings.streamMode !== 'sse') {
                showAcrylicDialog('∞ 无上限模式需要切换到 SSE 流式输出才能生效，否则将瞬间输出所有内容。');
            }
            settings.contentSpeed = v;
            saveSettings();
        });
        
        // 深度思考开关（居中，360° 旋转动画）
        setupThinkingToggle();
        
        // 工具调用开关（右侧，缩放动画）
        setupToolToggle();
    });
    
    function setupToggleBase(barId, getState, setState) {
        const bar = document.getElementById(barId);
        if (!bar) return null;
        bar.classList.toggle('active', getState());
        return bar;
    }
    
    function setupThinkingToggle() {
        const bar = document.getElementById('thinkToggleBar');
        const icon = document.getElementById('thinkBarIcon');
        if (!bar || !icon) return;
        
        bar.classList.toggle('active', settings.thinking !== false);
        
        bar.onclick = () => {
            const newActive = !bar.classList.contains('active');
            
            // 360° 旋转一周后停在原位，只变颜色
            icon.style.transition = 'transform 0.25s ease';
            icon.style.transform = 'rotate(360deg)';
            
            setTimeout(() => {
                icon.style.transition = 'none';
                icon.style.transform = 'rotate(0deg)';
                bar.classList.toggle('active', newActive);
                settings.thinking = newActive;
                saveSettings();
                
                requestAnimationFrame(() => {
                    icon.style.transition = 'transform 0.25s ease';
                });
            }, 250);
        };
    }
    
    function setupToolToggle() {
        const bar = document.getElementById('toolToggleBar');
        const icon = bar ? bar.querySelector('.tgl-icon') : null;
        if (!bar || !icon) return;
        
        bar.classList.toggle('active', settings.tools !== false);
        
        bar.onclick = () => {
            const newActive = !bar.classList.contains('active');
            
            // 缩放 0.8 → 1.0
            icon.style.transition = 'transform 0.15s ease';
            icon.style.transform = 'scale(0.8)';
            
            setTimeout(() => {
                bar.classList.toggle('active', newActive);
                settings.tools = newActive;
                saveSettings();
                
                icon.style.transform = 'scale(1)';
                setTimeout(() => {
                    icon.style.transition = 'transform 0.2s ease';
                }, 150);
            }, 150);
        };
    }
    
    function setupSlider(inputId, valId, labels, onChange) {
        const slider = document.getElementById(inputId);
        const val = document.getElementById(valId);
        if (!slider) return;
        slider.addEventListener('input', function() {
            const idx = parseInt(this.value);
            if (val) val.textContent = labels[idx];
            onChange(idx);
        });
    }

// 加载设置
function loadSettings() {
    const saved = localStorage.getItem('ai-chat-settings');
    if (saved) {
        settings = { ...settings, ...JSON.parse(saved) };
    }
    document.getElementById('apiUrl').value = settings.apiUrl;
    document.getElementById('apiKey').value = settings.apiKey;
    document.getElementById('modelSelect').value = settings.model;
    document.getElementById('personaInput').value = settings.persona || '';
    document.getElementById('streamMode').value = settings.streamMode || 'standard';
    const ctxIdx = settings.contextLength !== undefined ? settings.contextLength : 3;
    document.getElementById('ctxSlider').value = ctxIdx;
    document.getElementById('ctxSliderVal').textContent = CTX_LABELS[ctxIdx];
    const tsIdx = settings.thinkSpeed !== undefined ? settings.thinkSpeed : 2;
    document.getElementById('thinkSpeed').value = tsIdx;
    document.getElementById('thinkSpeedVal').textContent = SPEED_VALUES[tsIdx] ? SPEED_VALUES[tsIdx] + ' Token/s' : '∞ (SSE)';
    const csIdx = settings.contentSpeed !== undefined ? settings.contentSpeed : 3;
    document.getElementById('contentSpeed').value = csIdx;
    document.getElementById('contentSpeedVal').textContent = SPEED_VALUES[csIdx] ? SPEED_VALUES[csIdx] + ' Token/s' : '∞ (SSE)';
    document.getElementById('autoCompleteUrl').checked = settings.autoCompleteUrl !== false;
}

// 保存设置
function saveSettings() {
    settings.apiUrl = document.getElementById('apiUrl').value;
    settings.apiKey = document.getElementById('apiKey').value;
    settings.model = document.getElementById('modelSelect').value;
    settings.persona = document.getElementById('personaInput').value || '';
    settings.streamMode = document.getElementById('streamMode').value || 'standard';
    settings.contextLength = parseInt(document.getElementById('ctxSlider').value) || 3;
    settings.thinkSpeed = parseInt(document.getElementById('thinkSpeed').value) || 2;
    settings.contentSpeed = parseInt(document.getElementById('contentSpeed').value) || 3;
    settings.autoCompleteUrl = document.getElementById('autoCompleteUrl').checked;
    localStorage.setItem('ai-chat-settings', JSON.stringify(settings));
}

// 应用主题
function applyTheme() {
    document.documentElement.setAttribute('data-theme', settings.theme);
    const toggle = document.getElementById('themeToggle');
    const label = document.getElementById('themeLabel');
    if (toggle) {
        toggle.checked = settings.theme === 'dark';
    }
    if (label) {
        label.textContent = settings.theme === 'dark' ? '深色模式' : '亮色模式';
    }
}

// 主题切换
function setupThemeToggle() {
    const toggle = document.getElementById('themeToggle');
    if (toggle) {
        toggle.addEventListener('change', function() {
            settings.theme = this.checked ? 'dark' : 'light';
            applyTheme();
            saveSettings();
        });
    }
}

// 切换设置面板
function toggleSettings() {
    const panel = document.getElementById('settingsPanel');
    if (panel) {
        if (panel.classList.contains('open')) {
            // 关闭：滑出
            panel.classList.remove('open');
            // 滑出动画结束后恢复初始状态
            panel.addEventListener('transitionend', function onEnd() {
                panel.removeEventListener('transitionend', onEnd);
                panel.style.removeProperty('display');
            });
        } else {
            // 打开：先确保可见，再触发滑入动画
            panel.style.display = 'block';
            // 强制回流确保display生效后再添加open类
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    panel.classList.add('open');
                });
            });
        }
    }
}

// 创建新对话
function createNewChat() {
    const chatId = 'chat-' + Date.now();
    const chat = {
        id: chatId,
        title: '新对话',
        messages: [],
        summary: '',
        accTokens: 0,
        createdAt: new Date().toISOString()
    };
    chats.unshift(chat);
    currentChatId = chatId;
    updateChatHistory();
    clearChatMessages();
    addWelcomeMessage();
    saveChats();
    updateContextStatus();
}

// 更新对话历史
function updateChatHistory() {
    const container = document.getElementById('chatHistory');
    if (!container) return;
    
    container.innerHTML = '';
    chats.forEach(chat => {
        const item = document.createElement('div');
        item.className = 'chat-history-item' + (chat.id === currentChatId ? ' active' : '');
        item.textContent = chat.title;
        item.onclick = () => loadChat(chat.id);
        
        // 右键删除
        item.oncontextmenu = (e) => {
            e.preventDefault();
            showDeleteMenu(e, chat.id);
        };
        
        container.appendChild(item);
    });
}

// 加载对话
async function loadChat(chatId) {
    const chat = chats.find(c => c.id === chatId);
    if (!chat) return;
    
    currentChatId = chatId;
    updateChatHistory();
    clearChatMessages();
    
    // 显示历史消息
    const container = document.getElementById('chatMessages');
    let pendingThink = null; // 待显示的思考内容（兼容旧版存储顺序）

    chat.messages.forEach(msg => {
        if (msg.role === 'tool_call' || msg.role === 'tool_result') {
            // 工具调用记录用特殊样式
            if (!container) return;
            const div = document.createElement('div');
            div.className = 'chat-msg tool-call';
            const icon = msg.role === 'tool_call' ? '&#9881;' : '&#9989;';
            div.innerHTML = `<div class="chat-bubble"><span class="tool-icon">${icon}</span> ${msg.content}</div>`;
            container.appendChild(div);
        } else if (msg.role === 'think') {
            pendingThink = msg.content; // 缓存，等下一个 assistant 渲染
        } else if (msg.role === 'assistant') {
            // 先渲染缓存的思考（如果有）
            if (pendingThink) {
                const { toggle, block } = createThinkBlock(pendingThink);
                container.appendChild(toggle);
                container.appendChild(block);
                pendingThink = null;
            }
            addMessage(msg.role, msg.content, false);
        } else {
            addMessage(msg.role, msg.content, false);
        }
    });

    // 如果有遗留的思考（没有对应的 assistant，不可能但兜底）
    if (pendingThink && container) {
        const { toggle, block } = createThinkBlock(pendingThink);
        container.appendChild(toggle);
        container.appendChild(block);
    }
    
    // 从磁盘加载总结备份（仅当缓存为空时）
    if (!chat.summary) {
        try {
            const summary = await window.__TAURI__.core.invoke('read_summary_file', {
                chatId: chat.id
            });
            if (summary) {
                chat.summary = summary;
                saveChats();
            }
        } catch (e) {
            console.error('加载总结文件失败:', e);
        }
    }
    
    updateContextStatus();
}

// 清除聊天消息
function clearChatMessages() {
    const container = document.getElementById('chatMessages');
    if (container) {
        container.innerHTML = '';
    }
}

// 添加欢迎消息
function addWelcomeMessage() {
    const container = document.getElementById('chatMessages');
    if (container) {
        const welcome = document.createElement('div');
        welcome.className = 'welcome-message';
        welcome.innerHTML = `
            <h2 style="font-size:24px;font-weight:600;margin-bottom:12px;">欢迎使用 Soul Agent</h2>
            <p style="color:var(--text-secondary);font-size:14px;">开始与AI助手对话吧</p>
        `;
        container.appendChild(welcome);
    }
}

// 流式输出状态
let streamingCleanup = null;
let currentStreamMsgEl = null;

// 发送消息
async function sendMessage() {
    const input = document.getElementById('userInput');
    const message = input.value.trim();
    
    if (!message) return;
    
    // 添加用户消息
    addMessage('user', message, true);
    input.value = '';
    autoResizeTextarea(input);
    
    // 保存到当前对话
    const chat = chats.find(c => c.id === currentChatId);
    if (chat) {
        chat.messages.push({ role: 'user', content: message });
        if (chat.title === '新对话') {
            chat.title = message.substring(0, 30) + (message.length > 30 ? '...' : '');
            updateChatHistory();
        }
        saveChats();
    } else {
        return;
    }
    
    // 构建上下文消息数组
    const contextMessages = [];
    
    // 1. 如果有历史总结，作为 system 消息加入
    if (chat.summary) {
        contextMessages.push({
            role: 'system',
            content: '以下是之前的对话总结，请基于此继续对话：\n' + chat.summary
        });
    }
    
    // 2. 加入最近3条历史消息（当前消息已 push，取倒数第4到倒数第2）
    const recentMessages = chat.messages.length > 1
        ? chat.messages.slice(Math.max(0, chat.messages.length - 4), chat.messages.length - 1)
        : [];
    recentMessages.forEach(msg => {
        // 工具调用记录转为 assistant 文本，方便 AI 理解上下文
        if (msg.role === 'tool_call' || msg.role === 'tool_result') {
            contextMessages.push({ role: 'assistant', content: '[系统] ' + msg.content });
        } else if (msg.role === 'think') {
            contextMessages.push({ role: 'assistant', content: '[思考] ' + msg.content });
        } else {
            contextMessages.push({ role: msg.role, content: msg.content });
        }
    });
    
    // 3. 加入当前用户消息
    contextMessages.push({ role: 'user', content: message });
    
    // 4. 限制上下文总长度不超过 2K 字符
    //    优先级：保留当前消息 > 保留总结 > 保留历史消息
    let totalChars = contextMessages.reduce((sum, m) => sum + m.content.length, 0);
    
    if (totalChars > MAX_CTX_CHARS) {
        const firstIsSummary = contextMessages.length > 1 && contextMessages[0].role === 'system';
        
        // 从最旧的历史消息开始移除（跳过总结和当前消息）
        while (contextMessages.length > (firstIsSummary ? 2 : 1) && totalChars > MAX_CTX_CHARS) {
            const removeIdx = firstIsSummary ? 1 : 0;
            const removed = contextMessages.splice(removeIdx, 1)[0];
            totalChars -= removed.content.length;
        }
        
        // 如果还超过，裁剪总结内容
        if (totalChars > MAX_CTX_CHARS && firstIsSummary) {
            const overflow = totalChars - MAX_CTX_CHARS;
            const sysMsg = contextMessages[0];
            const prefix = '以下是之前的对话总结，请基于此继续对话：\n';
            const body = sysMsg.content.substring(prefix.length);
            if (body.length - overflow > 30) {
                sysMsg.content = prefix + body.substring(0, body.length - overflow - 3) + '...';
                totalChars = MAX_CTX_CHARS;
            } else {
                // 总结太短了，直接移除
                contextMessages.shift();
            }
        }
        
        // 最终保障：裁剪当前消息
        if (contextMessages.length > 0) {
            const last = contextMessages[contextMessages.length - 1];
            const restLen = contextMessages.slice(0, -1).reduce((s, m) => s + m.content.length, 0);
            const maxMsgLen = Math.max(50, MAX_CTX_CHARS - restLen - 3);
            if (last.content.length > maxMsgLen) {
                last.content = last.content.substring(0, maxMsgLen) + '...';
            }
        }
    }
    
    // 显示加载指示器
    showTypingIndicator();
    isProcessingMessage = true;
    showStopButton();
    
    try {
        // 同步当前选中的模型和API地址
        saveSettings();
        
        // 构建 Agent 消息数组（含工具提示词）
        const agentMessages = [];
        
        // 1. 工具系统提示词（告知 AI 可用工具）
        if (typeof TOOL_SYSTEM_PROMPT !== 'undefined') {
            agentMessages.push({ role: 'system', content: TOOL_SYSTEM_PROMPT });
        }
        
        // 2. 人设（用户自定义行为风格，不影响工具提示词）
        if (settings.persona) {
            agentMessages.push({ role: 'system', content: settings.persona });
        }
        
        // 3. 历史总结（如果有）
        const summaryIndex = contextMessages.findIndex(m => m.role === 'system' && m.content.startsWith('以下是之前的对话总结'));
        if (summaryIndex >= 0) {
            agentMessages.push(contextMessages[summaryIndex]);
        }
        
        // 4. 裁剪后的上下文消息（跳过已添加的总结）
        contextMessages.forEach(m => {
            if (m.role !== 'system') {
                agentMessages.push(m);
            }
        });
        
        // 5. 确保最后一条是当前用户消息
        // （如果上面已有，就不重复添加）
        const lastMsg = agentMessages[agentMessages.length - 1];
        if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== message) {
            agentMessages.push({ role: 'user', content: message });
        }
        
        // Agent 循环：处理工具调用
        let finalContent = null;
        let assistantContent = null;

        // 重置本轮阈值触发标记
        ctx80Triggered = false;

        // Agent 循环最大轮次（防止死循环）
        const MAX_AGENT_TURNS = 100;
        let agentTurnCount = 0;
        const deferredToolCalls = []; // 延迟到正文输出后再展示的工具调用

        // 停止请求时跳出循环
        function shouldStop() {
            return window.__stopRequested === true;
        }

        while (!finalContent && agentTurnCount < MAX_AGENT_TURNS && !shouldStop()) {
            agentTurnCount++;
            const toolsEnabled = settings.tools !== false;
            const tools = toolsEnabled ? [
                ...(typeof SYSTEM_TOOLS !== 'undefined' ? SYSTEM_TOOLS : []),
                ...(typeof WEB_TOOLS !== 'undefined' ? WEB_TOOLS : []),
                ...(typeof GIT_TOOLS !== 'undefined' ? GIT_TOOLS : [])
            ] : [];
            
            let result;
            let _streamUnlisten = null;

            if (settings.streamMode === 'native') {
                // 原生流式模式：监听 stream-token 事件实时追加到气泡
                if (window.__TAURI__?.event?.listen) {
                    window.__TAURI__.event.listen('stream-token', (event) => {
                        const bubble = document.querySelector('.chat-msg.assistant.streaming .chat-bubble');
                        if (bubble) {
                            bubble.textContent += event.payload;
                        }
                    }).then(u => { _streamUnlisten = u; });
                }

                result = await invokeWithRetry('chat_with_tools_stream', {
                    model: settings.model,
                    messages: agentMessages,
                    tools: tools,
                    forceTool: agentTurnCount >= 3,
                    thinking: settings.thinking !== false,
                    apiUrl: settings.apiUrl,
                    apiKey: settings.apiKey,
                    autoCompleteUrl: settings.autoCompleteUrl
                }, WAKE_RETRY_MAX);

                if (_streamUnlisten) { _streamUnlisten(); _streamUnlisten = null; }
                hideWakeBanner();
            } else {
                result = await invokeWithRetry('chat_with_tools', {
                    model: settings.model,
                    messages: agentMessages,
                    tools: tools,
                    forceTool: agentTurnCount >= 3,
                    thinking: settings.thinking !== false,
                    apiUrl: settings.apiUrl,
                    apiKey: settings.apiKey,
                    autoCompleteUrl: settings.autoCompleteUrl
                }, WAKE_RETRY_MAX);
                hideWakeBanner();
            }

            // 从 API 响应中获取上下文 token 使用量并累计
            const usage = result.usage;
            if (usage && usage.total_tokens) {
                chat.accTokens = (chat.accTokens || 0) + usage.total_tokens;
                saveChats();
                const pct = calcContextPct();
                updateContextStatus();
                await checkContextThreshold(pct);
            }
            
            const finishReason = result.finish_reason;
            const content = result.content || '';
            let toolCalls = result.tool_calls;

            // 原生流式降级：检测到工具调用时，发起非流式请求获取完整 tool_calls
            if (finishReason === 'tool_calls' && (!toolCalls || toolCalls.length === 0) && settings.streamMode === 'native') {
                const fallbackResult = await invokeWithRetry('chat_with_tools', {
                    model: settings.model,
                    messages: agentMessages,
                    tools: tools,
                    forceTool: agentTurnCount >= 3,
                    thinking: settings.thinking !== false,
                    apiUrl: settings.apiUrl,
                    apiKey: settings.apiKey,
                    autoCompleteUrl: settings.autoCompleteUrl
                });
                toolCalls = fallbackResult.tool_calls;
                Object.assign(result, fallbackResult);
            }
            
            if (finishReason === 'tool_calls' && toolCalls && toolCalls.length > 0) {
                // AI 请求调用工具（保留加载指示器，直至正文输出才开始移除）
                
                // 记录 AI 的 tool_calls 响应到消息历史
                agentMessages.push({
                    role: 'assistant',
                    content: null,
                    tool_calls: toolCalls.map(tc => ({
                        id: tc.id,
                        type: tc.type || 'function',
                        function: {
                            name: tc.function.name,
                            arguments: tc.function.arguments
                        }
                    }))
                });
                
                // 保存到聊天记录（以便下次对话能回溯工具调用）
                toolCalls.forEach(tc => {
                    let fnArgs = {};
                    try {
                        fnArgs = typeof tc.function.arguments === 'string'
                            ? JSON.parse(tc.function.arguments)
                            : tc.function.arguments;
                    } catch (e) { fnArgs = {}; }
                    const brief = Object.entries(fnArgs)
                        .map(([k, v]) => `${k}: ${String(v).substring(0, 40)}`)
                        .join(', ');
                    chat.messages.push({ role: 'tool_call', content: `使用 ${tc.function.name}(${brief})` });
                });
                saveChats();
                
                // 逐个执行工具（先执行，展示延后到正文输出完后）
                for (const tc of toolCalls) {
                    const fnName = tc.function.name;
                    let fnArgs = {};
                    try {
                        fnArgs = typeof tc.function.arguments === 'string'
                            ? JSON.parse(tc.function.arguments)
                            : tc.function.arguments;
                    } catch (e) {
                        fnArgs = {};
                    }
                    
                    // run_command 需要用户确认
                    let cancelled = false;
                    if (fnName === 'run_command') {
                        const command = fnArgs.command || '';
                        const confirmed = await showConfirmDialog(
                            `允许运行以下命令吗？`,
                            command,
                            '运行',
                            '取消'
                        );
                        if (!confirmed) {
                            agentMessages.push({
                                role: 'tool',
                                tool_call_id: tc.id,
                                content: '用户取消了命令执行'
                            });
                            cancelled = true;
                            deferredToolCalls.push({ name: fnName, args: fnArgs, cancelled: true });
                        }
                    }
                    
                    if (!cancelled) {
                        let toolResult = '';
                        try {
                            toolResult = await executeSystemTool(fnName, fnArgs);
                        } catch (err) {
                            toolResult = '工具执行失败: ' + err;
                        }
                        agentMessages.push({
                            role: 'tool',
                            tool_call_id: tc.id,
                            content: toolResult
                        });
                        const resultBrief = toolResult.length > 80
                            ? toolResult.substring(0, 80) + '...'
                            : toolResult;
                        chat.messages.push({ role: 'tool_result', content: resultBrief });
                        saveChats();
                        deferredToolCalls.push({ name: fnName, args: fnArgs });
                    }
                }
                
                // 继续下一轮 Agent 循环（每执行一次工具，轮次重置）
                agentTurnCount = 0;
                showTypingIndicator();
                
            } else {
                // AI 返回了文本内容
                // 检查是否包含 JSON 工具调用（兼容模型在文本里写 JSON 的情况）
                const textMatch = content.match(/\{+\s*"name"\s*:\s*"(\w+)"\s*,\s*"arguments"\s*:\s*(\{.+?\}\s*)\}+/);
                if (textMatch) {
                    const textToolName = textMatch[1];
                    let textToolArgs = {};
                    try {
                        textToolArgs = JSON.parse(textMatch[2]);
                    } catch (e) {
                        textToolArgs = {};
                    }
                    // 验证是否确实是已注册的工具
                    const knownTools = [
                        ...(typeof SYSTEM_TOOLS !== 'undefined' ? SYSTEM_TOOLS : []),
                        ...(typeof WEB_TOOLS !== 'undefined' ? WEB_TOOLS : []),
                        ...(typeof GIT_TOOLS !== 'undefined' ? GIT_TOOLS : [])
                    ];
                    const isKnown = knownTools.some(t => t.function.name === textToolName);
                    if (isKnown) {
                        // 伪装成工具调用
                        const fakeCallId = 'call_text_' + Date.now();
                        // 记录到消息历史
                        agentMessages.push({
                            role: 'assistant',
                            content: null,
                            tool_calls: [{
                                id: fakeCallId,
                                type: 'function',
                                function: { name: textToolName, arguments: JSON.stringify(textToolArgs) }
                            }]
                        });
                        // 执行工具（保留加载指示器）
                        addToolCallMessage(textToolName, textToolArgs);
                        let tr = '';
                        try {
                            tr = await executeSystemTool(textToolName, textToolArgs);
                        } catch (err) {
                            tr = '工具执行失败: ' + err;
                        }
                        agentMessages.push({ role: 'tool', tool_call_id: fakeCallId, content: tr });
                        agentTurnCount = 0;
                        showTypingIndicator();
                        continue;  // 继续 Agent 循环
                    }
                }
                // 没有工具调用，结束循环
                finalContent = content;
                // 保存深度思考过程（Qwen3 等模型）
                if (result.thinking) {
                    agentMessages._lastThinking = result.thinking;
                }
                if (content) {
                    assistantContent = content;
                }
            }
        }
        
        // 检查是否因达到最大轮次而退出（Agent 死循环保护）
        if (!finalContent) {
            finalContent = '抱歉，Agent 循环已超过最大限制（' + MAX_AGENT_TURNS + ' 轮），请简化需求后重试。';
        }
        
        // 移除加载指示器
        removeTypingIndicator();
        
        // 逐字输出最终内容（模拟流式效果）
        if (finalContent) {
            const container = document.getElementById('chatMessages');
            if (!container) return;

            const msgDiv = document.createElement('div');
            msgDiv.className = 'chat-msg assistant streaming';

            const bubble = document.createElement('div');
            bubble.className = 'chat-bubble';
            bubble.textContent = '';
            bubble.style.display = 'none'; // 思考期间隐藏气泡

            const time = document.createElement('div');
            time.className = 'chat-time';

            msgDiv.appendChild(bubble);
            msgDiv.appendChild(time);
            container.appendChild(msgDiv);

            // 如果有深度思考过程，在回答上方显示可折叠的思考区
            const lastThinking = agentMessages._lastThinking;
            if (lastThinking) {
                const thinkToggle = document.createElement('div');
                thinkToggle.className = 'think-toggle';
                thinkToggle.innerHTML = `<img class="think-icon" src="assets/thinker-icon.png" width="14" height="14"> 思考过程`;
                thinkToggle.onclick = () => {
                    const isCollapsed = thinkBlock.classList.contains('collapsed');
                    animateThinkBlock(thinkBlock, isCollapsed);
                    thinkToggle.classList.toggle('collapsed', !isCollapsed);
                };

                const thinkBlock = document.createElement('div');
                thinkBlock.className = 'think-block';

                const thinkInner = document.createElement('div');
                thinkInner.className = 'think-inner';
                thinkBlock.appendChild(thinkInner);

                msgDiv.prepend(thinkToggle, thinkBlock);

                // 确保滚动到可见位置
                container.scrollTop = container.scrollHeight;

                // 逐字输出思考过程（根据设置的速度）
                const thinkSpeed = getThinkSpeed();
                const thinkChars = lastThinking.split('');
                let ti = 0;
                let thinkBatch = 1;
                let thinkInterval = Math.round(1000 / (thinkSpeed > 0 ? thinkSpeed : 15));

                if (thinkSpeed > 0) {
                    thinkInterval = Math.round(1000 / thinkSpeed);
                }
                await new Promise((resolve) => {
                    function writeThink() {
                        const batch = thinkChars.slice(ti, ti + thinkBatch);
                        ti += batch.length;
                        thinkInner.textContent += batch.join('');
                        container.scrollTop = container.scrollHeight;
                        if (ti < thinkChars.length && thinkSpeed > 0 && !shouldStop()) {
                            setTimeout(writeThink, thinkInterval);
                        } else {
                            setTimeout(() => {
                                thinkBlock.classList.add('collapsed');
                                collapseThinkBlock(thinkBlock, thinkToggle);
                            }, 600);
                            resolve();
                        }
                    }
                    if (thinkSpeed > 0) {
                        setTimeout(writeThink, thinkInterval);
                    } else {
                        // 无上限：瞬间输出全部
                        thinkInner.textContent = lastThinking;
                        setTimeout(() => {
                            thinkBlock.classList.add('collapsed');
                            thinkToggle.classList.add('collapsed');
                        }, 300);
                        resolve();
                    }
                });
            }

            if (settings.streamMode === 'native') {
                // 原生流式：token 已通过 stream-token 事件在 Agent 循环中实时显示
                // 只需唤醒气泡、移除 streaming class
                bubble.style.display = '';
                msgDiv.classList.remove('streaming');
                time.textContent = new Date().toLocaleTimeString('zh-CN', {
                    hour: '2-digit', minute: '2-digit'
                });
                container.scrollTop = container.scrollHeight;
            } else if (settings.streamMode === 'sse') {
                const sseConfirmed = localStorage.getItem('ai-chat-sse-confirmed');
                if (!sseConfirmed) {
                    await showAcrylicDialog(
                        'SSE 流式输出模式下，每次回复将多消耗一次 API 调用，' +
                        '且 AI 回复内容可能与标准模式略有差异。是否继续？'
                    );
                    localStorage.setItem('ai-chat-sse-confirmed', '1');
                }

                let sseResolve = null;
                let sseReject = null;
                const ssePromise = new Promise((resolve, reject) => {
                    sseResolve = resolve;
                    sseReject = reject;
                });

                const onToken = (event) => {
                    const token = event.payload;
                    bubble.textContent += token;
                    container.scrollTop = container.scrollHeight;
                };

                let cleanup = null;
                const onEnd = () => {
                    if (cleanup) cleanup();
                    msgDiv.classList.remove('streaming');
                    time.textContent = new Date().toLocaleTimeString('zh-CN', {
                        hour: '2-digit',
                        minute: '2-digit'
                    });
                    if (sseResolve) sseResolve();
                };

                const startSSE = async () => {
                    const tu = await window.__TAURI__.event.listen('stream-token', onToken);
                    const eu = await window.__TAURI__.event.listen('stream-end', onEnd);
                    cleanup = () => { tu(); eu(); };
                    try {
                        await window.__TAURI__.core.invoke('chat_with_ollama_stream', {
                            model: settings.model,
                            messages: agentMessages,
                            apiUrl: settings.apiUrl,
                            apiKey: settings.apiKey
                        });
                    } catch (err) {
                        if (cleanup) cleanup();
                        if (sseReject) sseReject(err);
                    }
                };

                startSSE();

                try {
                    await ssePromise;
                } catch (err) {
                    console.error('SSE 流式失败，回退到标准模式:', err);
                }
            } else if (settings.streamMode === 'native') {
                // 原生流式：token 已在 Agent 循环中实时显示
                // 气泡已显示完毕，无需额外操作
            }

            // 标准模式（或 SSE 失败时回退）：逐字打字效果
            if (settings.streamMode === 'standard' || (settings.streamMode === 'sse' && bubble.textContent.length === 0)) {
                bubble.style.display = '';  // 显示气泡，开始输出正文
                const contentSpeed = getContentSpeed();
                const chars = finalContent.split('');
                let i = 0;
                const batchSize = 1;
                const interval = contentSpeed > 0 ? Math.round(1000 / contentSpeed) : 1;

                await new Promise((resolve) => {
                    function writeBatch() {
                        const batch = chars.slice(i, i + batchSize);
                        i += batch.length;
                        bubble.textContent += batch.join('');
                        container.scrollTop = container.scrollHeight;

                        if (i < chars.length && contentSpeed > 0 && !shouldStop()) {
                            setTimeout(writeBatch, interval);
                        } else {
                            msgDiv.classList.remove('streaming');
                            time.textContent = new Date().toLocaleTimeString('zh-CN', {
                                hour: '2-digit',
                                minute: '2-digit'
                            });
                            resolve();
                        }
                    }
                    setTimeout(writeBatch, interval);
                });
            }
            
            // 正文输出完毕，展示延迟的工具调用记录
            for (const dt of deferredToolCalls) {
                if (dt.cancelled) {
                    addToolCallMessage(dt.name + ' (已取消)', dt.args);
                } else {
                    addToolCallMessage(dt.name, dt.args);
                }
            }
            
            // 保存深度思考过程（在正文之前）
            if (agentMessages._lastThinking) {
                chat.messages.push({ role: 'think', content: agentMessages._lastThinking });
                saveChats();
            }

            // 保存到对话历史
            if (bubble.textContent) {
                chat.messages.push({ role: 'assistant', content: bubble.textContent });
                saveChats();
            }
            
            // 更新上下文状态栏
            updateContextStatus();
        }

        // 消息处理结束，检查待处理的自动总结
        if (chat._pendingSummary) {
            chat._pendingSummary = false;
            await triggerSummary(chat);
            chat.accTokens = 0;
            ctx80Triggered = false;
            updateContextStatus();
        }
        
    } catch (error) {
        removeTypingIndicator();
        
        addMessage('assistant', '抱歉，发生了错误：' + error, true);
        console.error('Chat error:', error);
    } finally {
        isProcessingMessage = false;
        showSendButton();
    }
}

/** 停止当前处理 */
function stopProcessing() {
    window.__stopRequested = true;
    // 禁用输入框
    document.getElementById('userInput').disabled = false;
}

/** 显示停止按钮 */
function showStopButton() {
    const send = document.getElementById('sendBtn');
    const stop = document.getElementById('stopBtn');
    if (send) send.style.display = 'none';
    if (stop) stop.style.display = '';
    window.__stopRequested = false;
}

/** 显示发送按钮 */
function showSendButton() {
    const send = document.getElementById('sendBtn');
    const stop = document.getElementById('stopBtn');
    if (send) send.style.display = '';
    if (stop) stop.style.display = 'none';
}

// 添加消息
function addMessage(role, content, animate = true) {
    const container = document.getElementById('chatMessages');
    if (!container) return;
    
    // 移除欢迎消息
    const welcome = container.querySelector('.welcome-message');
    if (welcome) {
        welcome.remove();
    }
    
    const msgDiv = document.createElement('div');
    msgDiv.className = 'chat-msg ' + role;
    
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.textContent = content;
    
    const time = document.createElement('div');
    time.className = 'chat-time';
    time.textContent = new Date().toLocaleTimeString('zh-CN', { 
        hour: '2-digit', 
        minute: '2-digit' 
    });
    
    msgDiv.appendChild(bubble);
    msgDiv.appendChild(time);
    container.appendChild(msgDiv);
    
    // 滚动到底部
    container.scrollTop = container.scrollHeight;
}

// 显示工具调用消息
function addToolCallMessage(toolName, args) {
    const container = document.getElementById('chatMessages');
    if (!container) return;
    
    const msgDiv = document.createElement('div');
    msgDiv.className = 'chat-msg tool-call';
    
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    
    const argsStr = Object.entries(args)
        .map(([k, v]) => {
            const valStr = typeof v === 'string' ? v : JSON.stringify(v);
            // 限制内容显示长度，避免代码刷屏
            const maxLen = 40;
            return valStr.length > maxLen
                ? `${k}: ${valStr.substring(0, maxLen)}...`
                : `${k}: ${valStr}`;
        })
        .join(', ');
    
    bubble.innerHTML = `<span class="tool-icon">&#9881;</span> 正在使用 <strong>${toolName}</strong>(${argsStr})`;
    
    msgDiv.appendChild(bubble);
    container.appendChild(msgDiv);
    container.scrollTop = container.scrollHeight;
}

// 显示输入指示器
function showTypingIndicator() {
    const container = document.getElementById('chatMessages');
    if (!container) return;
    
    const indicator = document.createElement('div');
    indicator.id = 'typingIndicator';
    indicator.className = 'chat-msg assistant';
    indicator.innerHTML = `
        <div class="typing-indicator">
            <span></span>
            <span></span>
            <span></span>
        </div>
    `;
    container.appendChild(indicator);
    container.scrollTop = container.scrollHeight;
}

// 移除输入指示器
function removeTypingIndicator() {
    const indicator = document.getElementById('typingIndicator');
    if (indicator) {
        indicator.remove();
    }
}

// ===== 上下文阈值检查与自动总结 =====

// Win11 亚克力风格确认对话框
function showAcrylicDialog(message) {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'acrylic-dialog-overlay';
        overlay.innerHTML = `
            <div class="acrylic-dialog">
                <div class="dialog-content">
                    <div class="dialog-icon">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#E8A040" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                            <line x1="12" y1="9" x2="12" y2="13"/>
                            <line x1="12" y1="17" x2="12.01" y2="17"/>
                        </svg>
                    </div>
                    <div class="dialog-msg">${message}</div>
                </div>
                <div class="dialog-actions">
                    <button class="btn btn-accent dialog-btn" id="dialogConfirm">确定</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        // 点击确定关闭
        overlay.querySelector('#dialogConfirm').onclick = () => {
            overlay.remove();
            resolve(true);
        };
    });
}

// Win11 亚克力风格确认对话框（是/否）
function showConfirmDialog(title, detail, confirmText, cancelText) {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'acrylic-dialog-overlay';
        overlay.innerHTML = `
            <div class="acrylic-dialog">
                <div class="dialog-content">
                    <div class="dialog-icon">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#E8A040" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                            <line x1="12" y1="9" x2="12" y2="13"/>
                            <line x1="12" y1="17" x2="12.01" y2="17"/>
                        </svg>
                    </div>
                    <div class="dialog-msg">
                        <div style="font-weight:500;margin-bottom:8px;">${title}</div>
                        <code style="display:block;background:var(--bg-hover);padding:8px 12px;border-radius:6px;font-size:12px;word-break:break-all;">${detail}</code>
                    </div>
                </div>
                <div class="dialog-actions" style="gap:8px;">
                    <button class="btn dialog-btn" id="dialogCancel" style="background:transparent;border:1px solid var(--border-subtle);color:var(--text-primary);">${cancelText || '取消'}</button>
                    <button class="btn btn-accent dialog-btn" id="dialogConfirm">${confirmText || '确定'}</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        overlay.querySelector('#dialogConfirm').onclick = () => {
            overlay.remove();
            resolve(true);
        };
        overlay.querySelector('#dialogCancel').onclick = () => {
            overlay.remove();
            resolve(false);
        };
    });
}

// 检查上下文阈值并触发总结
async function checkContextThreshold(pct) {
    if (!currentChatId) return;

    const chat = chats.find(c => c.id === currentChatId);
    if (!chat || chat.messages.length === 0) return;

    // 95%：强制触发总结（弹窗提示）
    if (pct >= 95) {
        await showAcrylicDialog('上下文使用率已达 95%，将自动总结对话以释放空间。');
        await triggerSummary(chat);
        chat.accTokens = 0;
        updateContextStatus();
        return;
    }

    // 80%：自动总结（无提示）
    if (pct >= 80 && !ctx80Triggered) {
        ctx80Triggered = true;

        if (isProcessingMessage) {
            chat._pendingSummary = true;
        } else {
            await triggerSummary(chat);
            chat.accTokens = 0;
            ctx80Triggered = false;
            updateContextStatus();
        }
    }
}

// 刷新模型列表
async function refreshModels() {
    const button = document.querySelector('.btn.btn-accent');
    const originalText = button ? button.textContent : '';
    if (button) {
        button.textContent = '加载中...';
        button.disabled = true;
    }
    
    try {
        // 先同步输入框的值到设置
        saveSettings();
        
        const models = await window.__TAURI__.core.invoke('get_ollama_models', {
            apiUrl: settings.apiUrl,
            apiKey: settings.apiKey,
            autoCompleteUrl: settings.autoCompleteUrl
        });
        
        const select = document.getElementById('modelSelect');
        if (select) {
            select.innerHTML = '';
            if (models.length === 0) {
                const option = document.createElement('option');
                option.value = '';
                option.textContent = '无可用模型';
                select.appendChild(option);
            } else {
                models.forEach(model => {
                    const option = document.createElement('option');
                    option.value = model;
                    option.textContent = model;
                    select.appendChild(option);
                });
            }
        }
    } catch (error) {
        console.error('Failed to fetch models:', error);
        const select = document.getElementById('modelSelect');
        if (select) {
            select.innerHTML = '';
            const option = document.createElement('option');
            option.value = '';
            option.textContent = '无法获取模型列表（服务未启动）';
            option.style.color = 'var(--danger)';
            select.appendChild(option);
        }
    } finally {
        if (button) {
            button.textContent = originalText || '刷新模型列表';
            button.disabled = false;
        }
    }
}

// 保存对话到本地
function saveChats() {
    localStorage.setItem('ai-chat-chats', JSON.stringify(chats));
}

// 从本地加载对话
function loadChats() {
    const saved = localStorage.getItem('ai-chat-chats');
    if (saved) {
        chats = JSON.parse(saved);
        updateChatHistory();
    }
}

// 处理键盘事件
function handleKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
    }
}

// 自动调整文本框高度
function setupAutoResize() {
    const textarea = document.getElementById('userInput');
    if (textarea) {
        textarea.addEventListener('input', function() {
            autoResizeTextarea(this);
            updateContextStatus();
        });
    }
}

function autoResizeTextarea(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 200) + 'px';
}

// 窗口控制
async function minimizeWindow() {
    try {
        await window.__TAURI__.core.invoke('minimize_window');
    } catch (e) {
        console.error('最小化失败:', e);
    }
}

async function maximizeWindow() {
    try {
        await window.__TAURI__.core.invoke('maximize_window');
    } catch (e) {
        console.error('最大化失败:', e);
    }
}

async function closeWindow() {
    try {
        await window.__TAURI__.core.invoke('close_window');
    } catch (e) {
        console.error('关闭失败:', e);
    }
}

// 初始化时加载对话
loadChats();

// 右键删除菜单
let deleteMenu = null;

function showDeleteMenu(event, chatId) {
    // 移除旧菜单
    if (deleteMenu) {
        deleteMenu.remove();
    }
    
    deleteMenu = document.createElement('div');
    deleteMenu.className = 'context-menu';
    deleteMenu.innerHTML = '<div class="context-menu-item">删除对话</div>';
    
    deleteMenu.querySelector('.context-menu-item').onclick = () => {
        deleteChat(chatId);
        deleteMenu.remove();
        deleteMenu = null;
    };
    
    document.body.appendChild(deleteMenu);
    
    // 定位菜单
    deleteMenu.style.position = 'fixed';
    deleteMenu.style.left = event.clientX + 'px';
    deleteMenu.style.top = event.clientY + 'px';
    deleteMenu.style.zIndex = '1000';
    
    // 点击其他地方关闭
    setTimeout(() => {
        document.addEventListener('click', function closeMenu() {
            if (deleteMenu) {
                deleteMenu.remove();
                deleteMenu = null;
            }
            document.removeEventListener('click', closeMenu);
        });
    }, 0);
}

async function deleteChat(chatId) {
    if (!confirm('确定要删除这个对话吗？')) {
        return;
    }
    
    // 删除磁盘上的总结文件
    try {
        await window.__TAURI__.core.invoke('delete_summary_file', {
            chatId: chatId
        });
    } catch (e) {
        console.error('删除总结文件失败:', e);
    }
    
    chats = chats.filter(c => c.id !== chatId);
    
    // 如果删除的是当前对话，切换到第一个
    if (chatId === currentChatId) {
        if (chats.length > 0) {
            loadChat(chats[0].id);
        } else {
            currentChatId = null;
            clearChatMessages();
            addWelcomeMessage();
        }
    }
    
    updateChatHistory();
    saveChats();
    updateContextStatus();
}

// 自动总结对话（上下文使用率达到80%/95%时触发）
async function triggerSummary(chat) {
    if (!chat || chat.messages.length === 0) return;
    
    try {
        saveSettings();
        
        console.log('正在生成对话总结...');
        
        // 构建总结请求：发送所有消息 + 总结提示词
        const summaryMessages = chat.messages.map(m => ({
            role: m.role,
            content: m.content
        }));
        summaryMessages.push({
            role: 'user',
            content: '请对以上对话进行简要总结，提炼关键内容和结论，用中文回答。'
        });
        
        const summary = await window.__TAURI__.core.invoke('chat_non_streaming', {
            model: settings.model,
            messages: summaryMessages,
            apiUrl: settings.apiUrl,
            apiKey: settings.apiKey
        });
        
        // 存储总结并重置轮次计数
        chat.summary = summary;
        saveChats();
        
        // 持久化到磁盘文件
        try {
            await window.__TAURI__.core.invoke('write_summary_file', {
                chatId: chat.id,
                summary: summary
            });
        } catch (e) {
            console.error('保存总结文件失败:', e);
        }
        
        console.log('对话总结已生成');
    } catch (error) {
        console.error('生成总结失败:', error);
    }
}

/* ===== 深度思考文本框（CSS grid-template-rows 过渡驱动） ===== */

/**
 * 展开/收起思考文本框
 * 策略：CSS grid-template-rows: 1fr ↔ 0fr 过渡，JS 只切换 collapsed class
 */
function animateThinkBlock(block, expand) {
    if (expand) {
        block.classList.remove('collapsed');
    } else {
        block.classList.add('collapsed');
    }
}

/** 创建思考块，返回 {toggle, block} */
function createThinkBlock(content) {
    const toggle = document.createElement('div');
    toggle.className = 'think-toggle collapsed';
    toggle.innerHTML = `<img class="think-icon" src="assets/thinker-icon.png" width="14" height="14"> 思考过程`;

    const inner = document.createElement('div');
    inner.className = 'think-inner';
    inner.textContent = content;

    const block = document.createElement('div');
    block.className = 'think-block collapsed';
    block.appendChild(inner);

    toggle.onclick = () => {
        const isCollapsed = block.classList.contains('collapsed');
        animateThinkBlock(block, isCollapsed);
        toggle.classList.toggle('collapsed', !isCollapsed);
    };

    return { toggle, block };
}

/** 直接展开思考块（不带动画，用于实时输出） */
function expandThinkBlockNow(block, toggle) {
    block.style.transition = 'none';
    block.classList.remove('collapsed');
    block.offsetHeight; // 强制 reflow
    block.style.transition = '';
    if (toggle) toggle.classList.remove('collapsed');
}

/** 收起思考块 */
function collapseThinkBlock(block, toggle) {
    animateThinkBlock(block, false);
    if (toggle) toggle.classList.add('collapsed');
}
