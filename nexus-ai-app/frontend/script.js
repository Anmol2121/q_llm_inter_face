// DOM Elements
const messagesContainer = document.getElementById('messagesContainer');
const messageInput = document.getElementById('messageInput');
const sendBtn = document.getElementById('sendBtn');
const voiceBtn = document.getElementById('voiceBtn');
const stopContainer = document.getElementById('stopContainer');
const stopBtn = document.getElementById('stopBtn');
const themeToggleBtn = document.getElementById('themeToggleBtn');
const deleteChatBtn = document.getElementById('deleteChatBtn');
const newChatBtn = document.getElementById('newChatBtn');
const chatHistoryList = document.getElementById('chatHistoryList');
const headerLogoWrapper = document.querySelector('.chat-header h1'); 
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const voiceOverlay = document.getElementById('voiceOverlay');
const voiceCancelBtn = document.getElementById('voiceCancelBtn');
const clearAllBtn = document.getElementById('clearAllBtn');
const exportChatBtn = document.getElementById('exportChatBtn');
const suggestionChips = document.getElementById('suggestionChips');
const modelStatusTooltip = document.getElementById('modelStatusTooltip');
const modelStatusText = document.getElementById('modelStatusText');
const menuToggle = document.getElementById('menuToggle');
const sidebar = document.querySelector('.sidebar');

// New elements for added features
const scrollToBottomBtn = document.createElement('button');
scrollToBottomBtn.className = 'scroll-to-bottom-btn';
scrollToBottomBtn.innerHTML = '↓';
scrollToBottomBtn.title = 'Scroll to bottom';
document.querySelector('.chat-area').appendChild(scrollToBottomBtn);

const counterDiv = document.createElement('div');
counterDiv.className = 'counter';
counterDiv.innerHTML = '<span id="charCount">0</span> characters | <span id="wordCount">0</span> words';
document.querySelector('.input-container').after(counterDiv);

// State
let currentConversationId = null;
let conversations = new Map();
let isStreaming = false;
let abortController = null;
let recognition = null;
let isRecording = false;
let lastUserMessage = null;

// For incremental streaming update
let currentStreamingMessageElement = null;

const API_URL = '/chat';
const HEALTH_URL = '/health';

// ---------- Theme Logic ----------
function toggleTheme() {
    const isDark = document.body.getAttribute('data-theme') === 'dark';
    if (isDark) {
        document.body.removeAttribute('data-theme');
        themeToggleBtn.textContent = '🌙';
        localStorage.setItem('nexusTheme', 'light');
    } else {
        document.body.setAttribute('data-theme', 'dark');
        themeToggleBtn.textContent = '☀️';
        localStorage.setItem('nexusTheme', 'dark');
    }
}

function loadTheme() {
    const savedTheme = localStorage.getItem('nexusTheme');
    if (savedTheme === 'dark') {
        document.body.setAttribute('data-theme', 'dark');
        themeToggleBtn.textContent = '☀️';
    }
}
themeToggleBtn.addEventListener('click', toggleTheme);
loadTheme();

// ---------- Markdown & Formatter Configuration ----------
marked.setOptions({
    highlight: function(code, lang) {
        const language = hljs.getLanguage(lang) ? lang : 'plaintext';
        return hljs.highlight(code, { language }).value;
    },
    breaks: true
});

function formatMessage(content) {
    let processedContent = content.replace(/([.?!])\s+(\d+\.\s)/g, "$1\n$2");
    processedContent = processedContent.replace(/([.?!])\s+([*-]\s)/g, "$1\n$2");
    return marked.parse(processedContent);
}

function attachCopyButtons() {
    const preBlocks = messagesContainer.querySelectorAll('pre');
    preBlocks.forEach(pre => {
        if (pre.querySelector('.copy-code-btn')) return;
        
        const btn = document.createElement('button');
        btn.className = 'copy-code-btn';
        btn.textContent = 'Copy';
        
        btn.addEventListener('click', () => {
            const code = pre.querySelector('code').innerText;
            navigator.clipboard.writeText(code).then(() => {
                btn.textContent = 'Copied!';
                btn.classList.add('copied');
                setTimeout(() => { 
                    btn.textContent = 'Copy'; 
                    btn.classList.remove('copied');
                }, 2000);
            });
        });
        pre.appendChild(btn);
    });
}

// ---------- Chat Storage & Management ----------
function loadConversations() {
    const saved = localStorage.getItem('nexusConversations');
    if (saved) {
        conversations = new Map(JSON.parse(saved));
        if (conversations.size === 0) createNewConversation();
        else {
            const sorted = Array.from(conversations.values()).sort((a,b) => b.timestamp - a.timestamp);
            currentConversationId = sorted[0].id;
            renderChatHistory();
            renderMessages(currentConversationId);
        }
    } else createNewConversation();
}

function saveConversations() {
    localStorage.setItem('nexusConversations', JSON.stringify(Array.from(conversations.entries())));
}

function createNewConversation() {
    const id = Date.now().toString();
    conversations.set(id, { id, messages: [], title: 'New Chat', timestamp: id });
    currentConversationId = id;
    renderChatHistory();
    renderMessages(id);
    saveConversations();
}

deleteChatBtn.addEventListener('click', () => {
    if (confirm("Are you sure you want to delete this conversation?")) {
        conversations.delete(currentConversationId);
        if(conversations.size === 0) createNewConversation();
        else {
            const sorted = Array.from(conversations.values()).sort((a,b) => b.timestamp - a.timestamp);
            currentConversationId = sorted[0].id;
        }
        renderChatHistory();
        renderMessages(currentConversationId);
        saveConversations();
    }
});

clearAllBtn.addEventListener('click', () => {
    if (confirm("⚠️ Are you sure you want to delete ALL conversations? This cannot be undone.")) {
        conversations.clear();
        createNewConversation();
        saveConversations();
        renderChatHistory();
        renderMessages(currentConversationId);
        showError("All conversations cleared.");
    }
});

exportChatBtn.addEventListener('click', () => {
    const conv = conversations.get(currentConversationId);
    if (!conv || conv.messages.length === 0) {
        showError("No messages to export.");
        return;
    }

    let exportText = `Conversation: ${conv.title}\n`;
    exportText += `Exported on: ${new Date().toLocaleString()}\n\n`;
    exportText += conv.messages
        .filter(m => !m.isStreaming)
        .map(msg => `${msg.role.toUpperCase()}:\n${msg.content}\n`).join('\n');
    
    const blob = new Blob([exportText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chat_${conv.title.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showError("Chat exported successfully.");
});

function renderChatHistory() {
    const convArray = Array.from(conversations.values()).sort((a,b) => b.timestamp - a.timestamp);
    chatHistoryList.innerHTML = convArray.map(conv => `
        <div class="chat-history-item ${conv.id === currentConversationId ? 'active' : ''}" data-id="${conv.id}">
            ${escapeHtml(conv.title.length > 30 ? conv.title.substring(0,30)+'...' : conv.title)}
        </div>
    `).join('');
    document.querySelectorAll('.chat-history-item').forEach(el => {
        el.addEventListener('click', () => switchConversation(el.dataset.id));
    });
}

function switchConversation(id) {
    if (isStreaming) return;
    currentConversationId = id;
    renderChatHistory();
    renderMessages(id);
    if (window.innerWidth <= 768) sidebar.classList.remove('open');
}

function renderMessages(conversationId) {
    const conv = conversations.get(conversationId);
    if (!conv || conv.messages.length === 0) {
        messagesContainer.innerHTML = `
            <div class="welcome-message">
                <div class="icon">
                    <svg class="prism-icon-welcome" viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="1.8">
                        <path d="M50 8L8 92H92L50 8Z" fill="var(--accent-color)"/>
                        <path d="M50 16V92" stroke="var(--bg-app)"/>
                        <path d="M22 84L50 50L78 84" stroke="var(--bg-app)"/>
                        <circle cx="50" cy="50" r="10" stroke="var(--bg-app)" stroke-width="1.5"/>
                    </svg>
                </div>
                <h2>How can I assist you today?</h2>
                <p>I am highly invaluable for achieving your specific goals.</p>
            </div>`;
        return;
    }

    const nonStreaming = conv.messages.filter(m => !m.isStreaming);
    messagesContainer.innerHTML = nonStreaming.map(msg => {
        const timestamp = msg.timestamp ? new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        const copyButton = `<button class="copy-message-btn" data-text="${escapeHtml(msg.content)}" title="Copy message">📋</button>`;
        const readButton = msg.role === 'assistant' ? `<button class="read-aloud-btn" data-text="${escapeHtml(msg.content)}" title="Read aloud">🔊</button>` : '';
        const actionsDiv = `<div class="message-actions">${copyButton}${readButton}</div>`;
        const timeSpan = timestamp ? `<span class="message-time">${timestamp}</span>` : '';
        return `
            <div class="message ${msg.role}">
                <div class="message-content-wrapper">
                    ${timeSpan}
                    <div class="message-content">${msg.role === 'assistant' ? formatMessage(msg.content) : escapeHtml(msg.content)}</div>
                    ${actionsDiv}
                </div>
            </div>`;
    }).join('');

    // If there is a streaming message, ensure it's appended (should be handled incrementally)
    const streamingMsg = conv.messages.find(m => m.isStreaming);
    if (streamingMsg && !currentStreamingMessageElement) {
        // This case should not happen because we create the element incrementally,
        // but just in case we fall back.
        const streamingEl = document.createElement('div');
        streamingEl.className = 'message assistant streaming';
        streamingEl.innerHTML = `<div class="message-content">${formatMessage(streamingMsg.content)}</div>`;
        messagesContainer.appendChild(streamingEl);
        currentStreamingMessageElement = streamingEl;
    }
    
    attachCopyButtons();
    attachMessageButtons();
    scrollToBottom();
    attachRegenerateButton();
    updateScrollButtonVisibility();
}

function attachMessageButtons() {
    document.querySelectorAll('.copy-message-btn').forEach(btn => {
        if (btn.hasListener) return;
        btn.addEventListener('click', (e) => {
            const text = btn.getAttribute('data-text');
            navigator.clipboard.writeText(text).then(() => {
                const originalText = btn.textContent;
                btn.textContent = '✓';
                setTimeout(() => { btn.textContent = originalText; }, 1500);
            });
        });
        btn.hasListener = true;
    });

    document.querySelectorAll('.read-aloud-btn').forEach(btn => {
        if (btn.hasListener) return;
        btn.addEventListener('click', (e) => {
            const text = btn.getAttribute('data-text');
            if ('speechSynthesis' in window) {
                const utterance = new SpeechSynthesisUtterance(text);
                utterance.lang = 'en-US';
                window.speechSynthesis.cancel();
                window.speechSynthesis.speak(utterance);
            } else {
                showError("Text-to-speech not supported in this browser.");
            }
        });
        btn.hasListener = true;
    });
}

// ---------- Streaming Optimized Updates ----------
function addMessageToCurrent(role, content, isStream = false) {
    const conv = conversations.get(currentConversationId);
    if (!conv) return;

    if (isStream) {
        // Find or create streaming message in conversation data
        let streamingMsg = conv.messages.find(m => m.isStreaming);
        if (streamingMsg) {
            streamingMsg.content += content;
        } else {
            streamingMsg = { role, content, isStreaming: true };
            conv.messages.push(streamingMsg);
        }

        // Update the DOM element incrementally
        if (currentStreamingMessageElement) {
            // Update existing streaming message element
            const contentDiv = currentStreamingMessageElement.querySelector('.message-content');
            if (contentDiv) {
                contentDiv.innerHTML = formatMessage(streamingMsg.content);
                attachCopyButtons(); // Re-attach copy buttons to any new code blocks
            }
        } else {
            // First token: create the element and append
            const streamingEl = document.createElement('div');
            streamingEl.className = 'message assistant streaming';
            streamingEl.innerHTML = `<div class="message-content">${formatMessage(streamingMsg.content)}</div>`;
            messagesContainer.appendChild(streamingEl);
            currentStreamingMessageElement = streamingEl;
            attachCopyButtons();
        }
        scrollToBottom();
    } else {
        // Non-streaming message: store normally and re-render all messages once
        const timestamp = Date.now();
        conv.messages.push({ role, content, timestamp });
        if (conv.messages.length === 1 && role === 'user') {
            conv.title = content.length > 30 ? content.substring(0,30)+'...' : content;
            renderChatHistory();
        }
        renderMessages(currentConversationId);
    }
    saveConversations();
}

function finalizeStreamingMessage() {
    const conv = conversations.get(currentConversationId);
    if (conv) {
        const idx = conv.messages.findIndex(m => m.isStreaming);
        if (idx !== -1) {
            conv.messages[idx].timestamp = Date.now();
            delete conv.messages[idx].isStreaming;
        }
        saveConversations();
        renderMessages(currentConversationId); // final render to fix formatting and remove streaming class
    }
    headerLogoWrapper.classList.remove('is-thinking');
    stopContainer.style.display = 'none';
    currentStreamingMessageElement = null; // reset for next stream
}

function scrollToBottom() {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

// ---------- API, Streaming & Stopping ----------
async function sendMessage(text) {
    if (!text.trim() || isStreaming) return;

    lastUserMessage = text;

    addMessageToCurrent('user', text);
    
    const history = conversations.get(currentConversationId).messages
        .filter(m => !m.isStreaming)
        .slice(-20)
        .map(m => ({ role: m.role, content: m.content }));

    isStreaming = true;
    sendBtn.disabled = true;
    messageInput.disabled = true;
    
    stopContainer.style.display = 'block';
    headerLogoWrapper.classList.add('is-thinking');

    // Start streaming message (creates element on first token)
    addMessageToCurrent('assistant', '', true);

    abortController = new AbortController();

    try {
        const response = await fetch(API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messages: history }),
            signal: abortController.signal
        });

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n\n');
            buffer = lines.pop();

            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const data = line.slice(6);
                    if (data === '[DONE]') {
                        finalizeStreamingMessage();
                        break;
                    }
                    try {
                        const parsed = JSON.parse(data);
                        if (parsed.token) {
                            addMessageToCurrent('assistant', parsed.token, true);
                        }
                    } catch (e) { 
                        console.error('Stream parsing error', e);
                    }
                }
            }
        }
    } catch (error) {
        if (error.name === 'AbortError') {
            console.log("Generation stopped by user.");
            finalizeStreamingMessage();
        } else {
            console.error('Error:', error);
            showError('Failed to get response. Is the backend running?');
            const conv = conversations.get(currentConversationId);
            const idx = conv.messages.findIndex(m => m.isStreaming);
            if (idx !== -1) {
                conv.messages.splice(idx, 1);
                saveConversations();
                renderMessages(currentConversationId);
            }
        }
    } finally {
        isStreaming = false;
        sendBtn.disabled = false;
        messageInput.disabled = false;
        stopContainer.style.display = 'none';
        headerLogoWrapper.classList.remove('is-thinking');
        messageInput.focus();
    }
}

stopBtn.addEventListener('click', () => {
    if (abortController) {
        abortController.abort();
    }
});

function showError(message) {
    const errorDiv = document.createElement('div');
    errorDiv.className = 'error-message';
    errorDiv.textContent = `⚠️ ${message}`;
    messagesContainer.appendChild(errorDiv);
    setTimeout(() => errorDiv.remove(), 5000);
    scrollToBottom();
}

// ---------- Backend Health Check ----------
async function checkBackendConnection() {
    try {
        const response = await fetch(HEALTH_URL);
        const data = await response.json();
        if (data.status === 'healthy' && data.model_loaded) {
            statusDot.className = 'status-dot connected';
            statusText.textContent = 'Ready';
        } else {
            statusDot.className = 'status-dot error';
            statusText.textContent = 'Offline';
        }
    } catch (error) {
        statusDot.className = 'status-dot error';
        statusText.textContent = 'Offline';
    }
}

// ---------- Voice Input Logic ----------
function initSpeechRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) {
        recognition = new SpeechRecognition();
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.lang = 'en-US';

        recognition.onstart = () => {
            isRecording = true;
            voiceBtn.classList.add('recording');
            voiceOverlay.style.display = 'flex';
        };
        recognition.onend = () => {
            isRecording = false;
            voiceBtn.classList.remove('recording');
            voiceOverlay.style.display = 'none';
        };
        recognition.onresult = (event) => {
            const transcript = event.results[0][0].transcript;
            messageInput.value = transcript;
            autoResizeTextarea();
            updateCounter();
            sendMessage(transcript);
        };
        recognition.onerror = (event) => {
            isRecording = false;
            voiceBtn.classList.remove('recording');
            voiceOverlay.style.display = 'none';
            showError('Voice recognition error: ' + event.error);
        };
    } else {
        voiceBtn.style.opacity = '0.5';
        voiceBtn.title = 'Voice input not supported by browser';
        voiceBtn.disabled = true;
    }
}

function handleVoice() {
    if (recognition && !isRecording && !isStreaming) recognition.start();
    else if (recognition && isRecording) recognition.stop();
}

// ---------- Regenerate Feature ----------
function regenerateLastResponse() {
    if (!lastUserMessage || isStreaming) return;
    const conv = conversations.get(currentConversationId);
    if (conv && conv.messages.length > 0 && conv.messages[conv.messages.length - 1].role === 'assistant') {
        conv.messages.pop();
        saveConversations();
        renderMessages(currentConversationId);
    }
    sendMessage(lastUserMessage);
}

function attachRegenerateButton() {
    const lastAssistantMsg = messagesContainer.querySelector('.message.assistant:last-child');
    if (!lastAssistantMsg || lastAssistantMsg.querySelector('.regenerate-btn')) return;
    if (lastAssistantMsg.classList.contains('streaming')) return;
    const btn = document.createElement('button');
    btn.className = 'regenerate-btn';
    btn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg> Regenerate';
    btn.title = 'Regenerate last response';
    btn.addEventListener('click', regenerateLastResponse);
    lastAssistantMsg.style.position = 'relative';
    lastAssistantMsg.appendChild(btn);
}

// ---------- Suggestion Chips ----------
if (suggestionChips) {
    suggestionChips.querySelectorAll('.suggestion-chip').forEach(chip => {
        chip.addEventListener('click', () => {
            const prompt = chip.getAttribute('data-prompt');
            if (prompt && !isStreaming) {
                messageInput.value = prompt;
                autoResizeTextarea();
                updateCounter();
                handleSend();
            }
        });
    });
}

// ---------- Model Status Tooltip ----------
async function updateModelStatus() {
    try {
        const response = await fetch(HEALTH_URL);
        const data = await response.json();
        const isLoaded = data.model_loaded;
        modelStatusText.textContent = isLoaded ? 'Loaded' : 'Not Loaded';
        modelStatusTooltip.style.display = 'block';
        if (isLoaded) {
            modelStatusTooltip.style.backgroundColor = 'var(--bg-app)';
        } else {
            modelStatusTooltip.style.backgroundColor = '#fdf6f6';
        }
    } catch (error) {
        modelStatusText.textContent = 'Unreachable';
        modelStatusTooltip.style.display = 'block';
    }
}

// ---------- Scroll to Bottom Button ----------
function updateScrollButtonVisibility() {
    const isNearBottom = messagesContainer.scrollHeight - messagesContainer.scrollTop - messagesContainer.clientHeight < 100;
    scrollToBottomBtn.style.display = isNearBottom ? 'none' : 'flex';
}

messagesContainer.addEventListener('scroll', () => {
    updateScrollButtonVisibility();
});

scrollToBottomBtn.addEventListener('click', () => {
    scrollToBottom();
    updateScrollButtonVisibility();
});

// ---------- Character/Word Counter ----------
function updateCounter() {
    const text = messageInput.value;
    const charCount = text.length;
    const wordCount = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
    document.getElementById('charCount').textContent = charCount;
    document.getElementById('wordCount').textContent = wordCount;
}

messageInput.addEventListener('input', () => {
    autoResizeTextarea();
    updateCounter();
});

// ---------- Input & Event Handlers ----------
function autoResizeTextarea() {
    messageInput.style.height = 'auto';
    messageInput.style.height = Math.min(messageInput.scrollHeight, 200) + 'px';
}

function handleSend() {
    const text = messageInput.value.trim();
    if (text && !isStreaming) {
        sendMessage(text);
        messageInput.value = '';
        autoResizeTextarea();
        updateCounter();
    }
}

messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { 
        e.preventDefault(); 
        handleSend(); 
    }
});

sendBtn.addEventListener('click', handleSend);
voiceBtn.addEventListener('click', handleVoice);
newChatBtn.addEventListener('click', createNewConversation);

document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === 'Enter' && !isStreaming) {
        e.preventDefault();
        handleSend();
    }
    if (e.key === 'Escape' && isStreaming) {
        if (abortController) abortController.abort();
    }
});

function escapeHtml(text) {
    const div = document.createElement('div'); 
    div.textContent = text; 
    return div.innerHTML;
}

// ---------- Menu Toggle for Mobile ----------
if (menuToggle) {
    menuToggle.addEventListener('click', () => {
        sidebar.classList.toggle('open');
    });
}

// ---------- Initialization ----------
window.addEventListener('load', () => {
    loadConversations();
    initSpeechRecognition();
    checkBackendConnection();
    setInterval(checkBackendConnection, 30000);
    messageInput.focus();
    updateCounter();

    voiceCancelBtn.addEventListener('click', () => {
        if (recognition && isRecording) {
            recognition.stop();
        }
    });

    updateModelStatus();
    setInterval(updateModelStatus, 30000);
});