// Configuração da integração com o OpenClaw.
// Substitua apenas a URL base quando for apontar para a sua VPS.
const OPENCLAW_URL = 'COLOQUE_AQUI_MINHA_URL';
const OPENCLAW_ENDPOINT = '/api/v1/session/current/messages';
const OPENCLAW_WS_URL = 'wss://openclaw-aley.srv1548840.hstgr.cloud';
const OPENCLAW_TIMEOUT_MS = 30000;
const OPENCLAW_SESSION_KEY = 'unimind-openclaw-session-id';
const OPENCLAW_AGENT_NAME = 'UniMind';
const OPENCLAW_GATEWAY_TOKEN = 'COLOQUE_AQUI_SEU_TOKEN';
const OPENCLAW_TRANSPORT_MODE = 'auto';
const OPENCLAW_CHANNEL = 'webchat';

// Estado da aplicação.
const INITIAL_GREETING = 'Olá! Sou o UniMind, seu companheiro de apoio emocional. Como você está se sentindo hoje?';
let currentScreen = 'landing';
let messages = [
  {
    role: 'ai',
    content: INITIAL_GREETING
  }
];
let currentConversationId = getOrCreateConversationId();
let isWaitingForOpenClaw = false;

// Gera um identificador simples para a sessão atual do chat.
function createConversationId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }

  return `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Lê ou cria a sessão de conversa usada pelo OpenClaw.
function getOrCreateConversationId() {
  try {
    const storedId = window.sessionStorage.getItem(OPENCLAW_SESSION_KEY);
    if (storedId) {
      return storedId;
    }

    const newId = createConversationId();
    window.sessionStorage.setItem(OPENCLAW_SESSION_KEY, newId);
    return newId;
  } catch (error) {
    return createConversationId();
  }
}

// Atualiza a sessão atual e mantém o valor persistido enquanto a aba estiver aberta.
function resetConversationId() {
  currentConversationId = createConversationId();

  try {
    window.sessionStorage.setItem(OPENCLAW_SESSION_KEY, currentConversationId);
  } catch (error) {
    // Se o navegador bloquear o storage, seguimos apenas em memória.
  }

  return currentConversationId;
}

// Escapa conteúdo textual antes de inserir no DOM.
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Converte quebras de linha em <br> sem expor HTML injetado pelo backend.
function formatMessageContent(content) {
  return escapeHtml(content).replace(/\n/g, '<br>');
}

// Monta o payload do OpenClaw em um único ponto de fácil ajuste.
function buildOpenClawPayload(message) {
  return {
    agent: OPENCLAW_AGENT_NAME,
    message,
    channel: OPENCLAW_CHANNEL,
    sessionKey: currentConversationId,
    sessionId: currentConversationId,
    conversationId: currentConversationId,
    input: message
    // Se o endpoint da sua VPS exigir outro formato, ajuste apenas este objeto.
  };
}


// Indica se uma configuração deixou de ser apenas placeholder.
function hasConfiguredValue(value, placeholder) {
  return Boolean(value) && value !== placeholder;
}
// Adiciona a resposta do OpenClaw em qualquer formato conhecido.
function normalizeOpenClawReply(payload) {
  const reply = extractOpenClawReply(payload);
  return reply;
}

// Verifica se a resposta HTTP pede para cair para WebSocket.
function shouldFallbackToWebSocket(error) {
  if (!error) {
    return false;
  }

  if (error.code === 'OPENCLAW_CORS_OR_NETWORK' || error.code === 'OPENCLAW_OFFLINE' || error.code === 'OPENCLAW_TIMEOUT') {
    return true;
  }

  if (error.code === 'OPENCLAW_HTTP_404' || error.code === 'OPENCLAW_HTTP_405' || error.code === 'OPENCLAW_HTTP_426') {
    return true;
  }

  return false;
}

// Constrói a URL do WebSocket com token quando necessário.
function buildOpenClawWebSocketUrl() {
  if (!OPENCLAW_WS_URL || OPENCLAW_WS_URL === 'COLOQUE_AQUI_MINHA_URL') {
    throw createOpenClawError('OPENCLAW_BAD_RESPONSE', 'A URL WebSocket do OpenClaw ainda não foi configurada.');
  }

  if (!OPENCLAW_GATEWAY_TOKEN || OPENCLAW_GATEWAY_TOKEN === 'COLOQUE_AQUI_SEU_TOKEN') {
    return OPENCLAW_WS_URL;
  }

  const separator = OPENCLAW_WS_URL.includes('?') ? '&' : '?';
  return `${OPENCLAW_WS_URL}${separator}token=${encodeURIComponent(OPENCLAW_GATEWAY_TOKEN)}`;
}

// Envia a mensagem pelo WebSocket do gateway e aguarda a resposta final.
function enviarPorWebSocket(message) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;
    let socket = null;
    let responseBuffer = '';

    const finishWithError = (error) => {
      if (settled) {
        return;
      }

      settled = true;

      if (timeoutId) {
        window.clearTimeout(timeoutId);
      }

      if (socket) {
        try {
          socket.close();
        } catch (closeError) {
          // Ignora falhas ao fechar o socket.
        }
      }

      reject(error);
    };

    const finishWithReply = (reply) => {
      if (settled) {
        return;
      }

      settled = true;

      if (timeoutId) {
        window.clearTimeout(timeoutId);
      }

      if (socket) {
        try {
          socket.close();
        } catch (closeError) {
          // Ignora falhas ao fechar o socket.
        }
      }

      resolve(reply);
    };

    try {
      socket = new WebSocket(buildOpenClawWebSocketUrl());
    } catch (connectionError) {
      reject(createOpenClawError('OPENCLAW_CORS_OR_NETWORK', 'Não foi possível iniciar a conexão WebSocket.', connectionError));
      return;
    }

    timeoutId = window.setTimeout(() => {
      finishWithError(createOpenClawError('OPENCLAW_TIMEOUT', 'A conexão WebSocket do OpenClaw expirou.'));
    }, OPENCLAW_TIMEOUT_MS);

    socket.addEventListener('open', () => {
      // Alguns gateways autenticam o socket com uma mensagem inicial.
      // Mantemos um formato flexível para facilitar ajuste futuro.
      if (hasConfiguredValue(OPENCLAW_GATEWAY_TOKEN, 'COLOQUE_AQUI_SEU_TOKEN')) {
        socket.send(JSON.stringify({
          type: 'auth',
          token: OPENCLAW_GATEWAY_TOKEN,
          sessionKey: currentConversationId,
          agent: OPENCLAW_AGENT_NAME
        }));
      }

      socket.send(JSON.stringify({
        type: 'message',
        ...buildOpenClawPayload(message)
      }));
    });

    socket.addEventListener('message', (event) => {
      let payload = event.data;

      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload);
        } catch (parseError) {
          payload = payload.trim();
        }
      }

      if (typeof payload === 'string') {
        responseBuffer = payload;
      } else {
        const reply = normalizeOpenClawReply(payload);
        if (reply) {
          finishWithReply(reply);
          return;
        }
      }

      if (typeof payload === 'object' && payload !== null) {
        if (payload.error || payload.status === 'error') {
          finishWithError(createOpenClawError('OPENCLAW_BAD_RESPONSE', 'O gateway WebSocket retornou erro.', payload));
          return;
        }

        if (payload.done || payload.final || payload.type === 'final' || payload.type === 'message') {
          const replyFromBuffer = responseBuffer.trim();
          if (replyFromBuffer) {
            finishWithReply(replyFromBuffer);
            return;
          }
        }
      }
    });

    socket.addEventListener('error', (event) => {
      finishWithError(createOpenClawError('OPENCLAW_CORS_OR_NETWORK', 'Falha na conexão WebSocket.', event));
    });

    socket.addEventListener('close', () => {
      if (!settled) {
        const replyFromBuffer = responseBuffer.trim();
        if (replyFromBuffer) {
          finishWithReply(replyFromBuffer);
          return;
        }

        finishWithError(createOpenClawError('OPENCLAW_CORS_OR_NETWORK', 'A conexão WebSocket foi encerrada antes da resposta.'));
      }
    });
  });
}

// Tenta primeiro HTTP e, se necessário, cai para WebSocket.
async function enviarParaOpenClaw(message) {
  const normalizedMode = String(OPENCLAW_TRANSPORT_MODE || 'auto').toLowerCase();

  if (normalizedMode === 'websocket') {
    return enviarPorWebSocket(message);
  }

  if (normalizedMode === 'http') {
    return enviarPorHttp(message);
  }

  try {
    return await enviarPorHttp(message);
  } catch (httpError) {
    if (!shouldFallbackToWebSocket(httpError)) {
      throw httpError;
    }

    return enviarPorWebSocket(message);
  }
}

// Envia a mensagem para o endpoint HTTP do OpenClaw usando fetch() com timeout.
async function enviarPorHttp(message) {
  if (!OPENCLAW_URL || OPENCLAW_URL === 'COLOQUE_AQUI_MINHA_URL') {
    throw createOpenClawError('OPENCLAW_BAD_RESPONSE', 'A URL base do OpenClaw ainda não foi configurada.');
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), OPENCLAW_TIMEOUT_MS);

  try {
    const response = await fetch(OPENCLAW_URL + OPENCLAW_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        ...(hasConfiguredValue(OPENCLAW_GATEWAY_TOKEN, 'COLOQUE_AQUI_SEU_TOKEN')
          ? { 'Authorization': `Bearer ${OPENCLAW_GATEWAY_TOKEN}` }
          : {})
        // Se o seu OpenClaw exigir cabeçalhos extras, ajuste aqui.
      },
      body: JSON.stringify(buildOpenClawPayload(message)),
      signal: controller.signal,
      credentials: 'omit'
    });

    const rawText = await response.text();
    let parsedBody = null;

    if (rawText) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch (parseError) {
        parsedBody = rawText;
      }
    }

    if (!response.ok) {
      throw createOpenClawError(
        `OPENCLAW_HTTP_${response.status}`,
        `OpenClaw retornou HTTP ${response.status}.`,
        parsedBody
      );
    }

    const reply = normalizeOpenClawReply(parsedBody);
    if (!reply) {
      throw createOpenClawError('OPENCLAW_EMPTY_RESPONSE', 'A API respondeu sem conteúdo útil.', parsedBody);
    }

    return reply;
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw createOpenClawError('OPENCLAW_TIMEOUT', 'A chamada para o OpenClaw expirou.');
    }

    if (error && error.code && error.code.startsWith('OPENCLAW_HTTP_')) {
      throw error;
    }

    if (error && error.code) {
      throw error;
    }

    if (!window.navigator.onLine) {
      throw createOpenClawError('OPENCLAW_OFFLINE', 'O navegador está offline.');
    }

    throw createOpenClawError('OPENCLAW_CORS_OR_NETWORK', 'Falha de rede, CORS ou indisponibilidade da API.', error);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

// Traduz erros de rede/HTTP em mensagens úteis para o chat.
function buildOpenClawErrorMessage(error) {
  if (!error) {
    return 'Não consegui falar com o OpenClaw agora. Tente novamente em instantes.';
  }

  if (error.code === 'OPENCLAW_TIMEOUT') {
    return 'A resposta demorou mais que o esperado. O OpenClaw pode estar lento ou sobrecarregado. Tente novamente.';
  }

  if (error.code === 'OPENCLAW_EMPTY_RESPONSE') {
    return 'O OpenClaw respondeu, mas a mensagem veio vazia. Verifique o formato do payload e o campo de resposta da API.';
  }

  if (error.code === 'OPENCLAW_OFFLINE') {
    return 'Não consegui conectar ao OpenClaw. Verifique se a VPS, o serviço e a rota estão online.';
  }

  if (error.code === 'OPENCLAW_CORS_OR_NETWORK') {
    return 'O navegador bloqueou a chamada ou não conseguiu alcançar a API. Verifique CORS, HTTPS, proxy reverso e disponibilidade da rota.';
  }

  if (error.code === 'OPENCLAW_HTTP_401') {
    return 'A API recusou a chamada com 401. Revise autenticação, token, cookie ou cabeçalhos obrigatórios.';
  }

  if (error.code === 'OPENCLAW_HTTP_500') {
    return 'O OpenClaw retornou 500. Normalmente isso indica erro interno no agente, no provedor de IA ou na aplicação da VPS.';
  }

  if (error.code === 'OPENCLAW_BAD_RESPONSE') {
    return 'A resposta da API veio em um formato inesperado. Ajuste o parser para o payload real do OpenClaw.';
  }

  return 'Não foi possível obter resposta do OpenClaw. Tente novamente.';
}

// Lança erros padronizados com código, para simplificar o tratamento na UI.
function createOpenClawError(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) {
    error.details = details;
  }
  return error;
}

// Navegação entre telas
function navigateTo(screen) {
  // Remover classe active de todas as telas
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  
  // Adicionar classe active na tela desejada
  document.getElementById(screen).classList.add('active');
  
  // Atualizar navegação
  updateNavigation(screen);
  
  currentScreen = screen;
}

// Atualizar estado da navegação
function updateNavigation(screen) {
  // Bottom nav
  document.querySelectorAll('.bottom-nav .nav-item').forEach((item, index) => {
    const screens = ['landing', 'chat', 'reports', 'settings'];
    item.classList.toggle('active', screens[index] === screen);
  });
  
  // Sidebar
  document.querySelectorAll('.sidebar-item').forEach((item, index) => {
    const screens = ['landing', 'chat', 'reports', 'settings'];
    item.classList.toggle('active', screens[index] === screen);
  });
}

// Enviar mensagem
async function sendMessage(event) {
  event.preventDefault();
  
  const input = document.getElementById('messageInput');
  const message = input.value.trim();
  
  if (!message) return;

  // Evita envios duplicados enquanto a API ainda está processando a resposta.
  if (isWaitingForOpenClaw) {
    return;
  }

  isWaitingForOpenClaw = true;
  
  // Adiciona a mensagem do usuário imediatamente para manter a UI responsiva.
  addMessage('user', message);
  input.value = '';
  
  // Esconde as sugestões após a primeira interação, como já acontecia antes.
  document.getElementById('chatSuggestions').style.display = 'none';
  
  // Mostra o indicador de digitação enquanto a requisição está em andamento.
  showTypingIndicator();
  
  try {
    const response = await enviarParaOpenClaw(message);
    addMessage('ai', response);
  } catch (error) {
    addMessage('ai', buildOpenClawErrorMessage(error));
  } finally {
    hideTypingIndicator();
    isWaitingForOpenClaw = false;
  }
}

// Enviar sugestão
function sendSuggestion(text) {
  document.getElementById('messageInput').value = text;
  sendMessage(new Event('submit', { cancelable: true }));
}

// Adicionar mensagem ao chat
function addMessage(role, content) {
  messages.push({ role, content });
  
  const chatMessages = document.getElementById('chatMessages');
  const messageEl = document.createElement('div');
  messageEl.className = `message message-${role}`;
  
  const avatarIcon = role === 'ai' 
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 8V4H8"/>
        <rect width="16" height="12" x="4" y="8" rx="2"/>
        <path d="M2 14h2"/>
        <path d="M20 14h2"/>
        <path d="M15 13v2"/>
        <path d="M9 13v2"/>
      </svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/>
        <circle cx="12" cy="7" r="4"/>
      </svg>`;
  
  messageEl.innerHTML = `
    <div class="message-avatar">${avatarIcon}</div>
    <div class="message-content">
      <p>${formatMessageContent(content)}</p>
    </div>
  `;
  
  chatMessages.appendChild(messageEl);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// Envia a mensagem digitada para o OpenClaw usando fetch() com timeout.
async function enviarParaOpenClaw(message) {
  if (!OPENCLAW_URL || OPENCLAW_URL === 'COLOQUE_AQUI_MINHA_URL') {
    throw createOpenClawError('OPENCLAW_BAD_RESPONSE', 'A URL base do OpenClaw ainda não foi configurada.');
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), OPENCLAW_TIMEOUT_MS);

  try {
    const response = await fetch(OPENCLAW_URL + OPENCLAW_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
        // Se o seu OpenClaw exigir autenticação, adicione o header aqui.
      },
      body: JSON.stringify(buildOpenClawPayload(message)),
      signal: controller.signal,
      credentials: 'omit'
    });

    const rawText = await response.text();
    let parsedBody = null;

    if (rawText) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch (parseError) {
        parsedBody = rawText;
      }
    }

    if (!response.ok) {
      throw createOpenClawError(
        `OPENCLAW_HTTP_${response.status}`,
        `OpenClaw retornou HTTP ${response.status}.`,
        parsedBody
      );
    }

    const reply = extractOpenClawReply(parsedBody);
    if (!reply) {
      throw createOpenClawError('OPENCLAW_EMPTY_RESPONSE', 'A API respondeu sem conteúdo útil.', parsedBody);
    }

    return reply;
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw createOpenClawError('OPENCLAW_TIMEOUT', 'A chamada para o OpenClaw expirou.');
    }

    if (error && error.code && error.code.startsWith('OPENCLAW_HTTP_')) {
      throw error;
    }

    if (error && error.code) {
      throw error;
    }

    if (!window.navigator.onLine) {
      throw createOpenClawError('OPENCLAW_OFFLINE', 'O navegador está offline.');
    }

    throw createOpenClawError('OPENCLAW_CORS_OR_NETWORK', 'Falha de rede, CORS ou indisponibilidade da API.', error);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

// Mostrar indicador de digitação
function showTypingIndicator() {
  const chatMessages = document.getElementById('chatMessages');
  const typingEl = document.createElement('div');
  typingEl.className = 'message message-ai';
  typingEl.id = 'typingIndicator';
  
  typingEl.innerHTML = `
    <div class="message-avatar">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 8V4H8"/>
        <rect width="16" height="12" x="4" y="8" rx="2"/>
        <path d="M2 14h2"/>
        <path d="M20 14h2"/>
        <path d="M15 13v2"/>
        <path d="M9 13v2"/>
      </svg>
    </div>
    <div class="message-content">
      <div class="typing-indicator">
        <span></span>
        <span></span>
        <span></span>
      </div>
    </div>
  `;
  
  chatMessages.appendChild(typingEl);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// Esconder indicador de digitação
function hideTypingIndicator() {
  const typingEl = document.getElementById('typingIndicator');
  if (typingEl) {
    typingEl.remove();
  }
}

// Iniciar nova conversa
function startNewChat() {
  resetConversationId();
  messages = [];
  
  const chatMessages = document.getElementById('chatMessages');
  chatMessages.innerHTML = '';
  addMessage('ai', INITIAL_GREETING);
  
  document.getElementById('chatSuggestions').style.display = 'flex';
  hideTypingIndicator();
  isWaitingForOpenClaw = false;
}

// Selecionar conversa no relatório
function selectConversation(index) {
  document.querySelectorAll('.conversation-item').forEach((item, i) => {
    item.classList.toggle('active', i === index);
  });
}

// Abrir modal de compartilhamento
function openShareModal() {
  document.getElementById('shareModal').classList.add('active');
}

// Fechar modal de compartilhamento
function closeShareModal(event) {
  if (!event || event.target === document.getElementById('shareModal')) {
    document.getElementById('shareModal').classList.remove('active');
  }
}

// Gerar relatório
function generateReport() {
  closeShareModal();
  alert('Relatório gerado com sucesso! Um PDF foi criado para você compartilhar com seu profissional de saúde mental.');
}

// Toggle modo escuro
function toggleDarkMode() {
  const isDark = document.getElementById('darkModeToggle').checked;
  document.documentElement.classList.toggle('dark', isDark);
  
  // Salvar preferência
  localStorage.setItem('unimind-dark-mode', isDark);
}

// Limpar histórico
function clearHistory() {
  if (confirm('Tem certeza que deseja limpar todo o histórico de conversas? Esta ação não pode ser desfeita.')) {
    messages = [];
    startNewChat();
    alert('Histórico limpo com sucesso!');
  }
}

// Inicialização
document.addEventListener('DOMContentLoaded', function() {
  // Carregar preferência de tema
  const savedDarkMode = localStorage.getItem('unimind-dark-mode');
  if (savedDarkMode !== null) {
    const isDark = savedDarkMode === 'true';
    document.documentElement.classList.toggle('dark', isDark);
    document.getElementById('darkModeToggle').checked = isDark;
  }
  
  // Fechar modal com Escape
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
      closeShareModal();
    }
  });
});