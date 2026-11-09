const API_BASE = 'https://api.mistral.ai/v1';

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export function createMistralClient({ apiKey, model, ttsModel, sttModel, ttsVoiceId }) {
  if (!apiKey) {
    throw new ApiError('MISTRAL_API_KEY is not configured. Set it in the environment or .env file.', 500);
  }

  async function request(path, { method = 'GET', body, form, raw = false } = {}) {
    const headers = { Authorization: `Bearer ${apiKey}` };
    let payload;
    if (form) {
      payload = form;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${API_BASE}${path}`, { method, headers, body: payload });
    if (!res.ok) {
      const text = await res.text();
      throw new ApiError(`Mistral API ${method} ${path} failed with ${res.status}: ${text.slice(0, 500)}`, res.status, text);
    }
    if (raw) return res;
    return res.json();
  }

  return {
    model,
    ttsModel,
    sttModel,
    ttsVoiceId,
    request,

    async ocrProcessImage(imageDataUrl) {
      const res = await request('/ocr', {
        method: 'POST',
        body: {
          model: 'mistral-ocr-latest',
          document: { type: 'image_url', image_url: imageDataUrl },
        },
      });
      const pages = res.pages ?? [];
      return pages.map((p) => p.markdown ?? '').join('\n\n').trim();
    },

    async speech({ text, voiceId, pace }) {
      const voiced = voiceId ?? ttsVoiceId;
      const input = pace ? `[pace=${pace}]${text}` : text;
      const res = await request('/audio/speech', {
        method: 'POST',
        body: { model: ttsModel, input, voice_id: voiced, response_format: 'mp3' },
      });
      if (!res.audio_data) {
        throw new ApiError('TTS response did not include audio_data', 502, JSON.stringify(res).slice(0, 300));
      }
      return { audio: res.audio_data, mime: 'audio/mpeg' };
    },

    async transcribe({ audioBase64, filename, language = 'fr' }) {
      const form = new FormData();
      form.append('model', sttModel);
      form.append('language', language);
      form.append('timestamp_granularities', 'segment');
      const bytes = Buffer.from(audioBase64, 'base64');
      form.append('file', new Blob([bytes]), filename);
      const res = await request('/audio/transcriptions', { method: 'POST', form });
      return {
        text: res.text ?? '',
        segments: res.segments ?? [],
      };
    },

    async createAgent(agent) {
      return request('/agents', { method: 'POST', body: agent });
    },

    async listAgents() {
      return request('/agents', { method: 'GET' });
    },

    async agentComplete(agentId, messages) {
      return request('/agents/completions', {
        method: 'POST',
        body: { agent_id: agentId, messages },
      });
    },

    async startWorkflowExecution(workflowIdentifier, input) {
      return request('/workflows/executions', {
        method: 'POST',
        body: { workflow_identifier: workflowIdentifier, input },
      });
    },

    async getWorkflowExecution(executionId) {
      return request(`/workflows/runs/${executionId}`, { method: 'GET' });
    },
  };
}
