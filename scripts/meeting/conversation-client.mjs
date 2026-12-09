const VALID_MODELS = new Set(['pro', 'flash', 'flash_lite']);

function normalizeBaseUrl(rawAddress) {
  const trimmed = String(rawAddress || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function getConversationServiceConfig(env = process.env) {
  const baseUrl = normalizeBaseUrl(env?.ANTIGRAVITY_LS_ADDRESS);
  const csrfToken = String(env?.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  const projectId = String(env?.ANTIGRAVITY_PROJECT_ID || '').trim();
  return {
    baseUrl,
    csrfToken,
    projectId,
    ready: Boolean(baseUrl && csrfToken),
  };
}

export function isConversationServiceConfigured(env = process.env) {
  return getConversationServiceConfig(env).ready;
}

export function normalizeAntigravityModel(model, fallback = 'pro') {
  const clean = String(model || '').trim().toLowerCase();
  if (VALID_MODELS.has(clean)) return clean;
  return VALID_MODELS.has(fallback) ? fallback : 'pro';
}

async function postConversationRpc(method, body, { env = process.env, fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  const cfg = getConversationServiceConfig(env);
  if (!cfg.ready) {
    throw new Error(
      'Antigravity ConversationService ไม่พร้อมใช้งานในโปรเซส MCP Server (ไม่พบ ANTIGRAVITY_LS_ADDRESS หรือ ANTIGRAVITY_CSRF_TOKEN)'
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${cfg.baseUrl}/product.v1.ConversationService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': cfg.csrfToken,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(`ConversationService/${method} failed (${res.status}): ${errText || res.statusText}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function createBackgroundConversation(
  { prompt, title, model = 'pro', tags = ['along-meeting'], projectId } = {},
  options = {}
) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    throw new Error('Prompt is required to create a background conversation');
  }

  const payload = {
    ...(title && String(title).trim() ? { title: String(title).trim() } : {}),
    model: normalizeAntigravityModel(model, 'pro'),
    ...(Array.isArray(tags) && tags.length > 0 ? { tags } : {}),
    ...(projectId && String(projectId).trim() ? { projectId: String(projectId).trim() } : {}),
    prompt: [{ text: cleanPrompt }],
  };

  const data = await postConversationRpc('CreateConversation', payload, options);
  const conv = data?.conversation || {};
  const conversationId = typeof conv.id === 'string' ? conv.id : '';
  if (!conversationId) {
    throw new Error('ConversationService/CreateConversation returned no conversation ID');
  }

  return {
    conversationId,
    title: conv.annotations?.title || payload.title || '',
    runState: conv.state?.runState || 'RUN_STATE_RUNNING',
    summary: conv.state?.summary || '',
    updateTime: conv.state?.updateTime || null,
  };
}

export async function getConversationStatus(conversationId, options = {}) {
  const cleanId = String(conversationId || '').trim();
  if (!cleanId) {
    throw new Error('conversationId is required');
  }

  const data = await postConversationRpc(
    'GetConversation',
    { conversationId: cleanId },
    { timeoutMs: 4000, ...options }
  );
  const conv = data?.conversation || data || {};
  return {
    conversationId: conv.id || cleanId,
    runState: conv.state?.runState || 'RUN_STATE_UNKNOWN',
    summary: conv.state?.summary || '',
    updateTime: conv.state?.updateTime || null,
  };
}

export async function deleteConversation(conversationId, options = {}) {
  const cleanId = String(conversationId || '').trim();
  if (!cleanId) {
    throw new Error('conversationId is required');
  }

  await postConversationRpc(
    'DeleteConversation',
    { conversationId: cleanId },
    { timeoutMs: 5000, ...options }
  );
  return {
    deleted: true,
    conversationId: cleanId,
  };
}
