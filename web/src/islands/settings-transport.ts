import type {
  SaveErrorPayload,
  SaveOutcome,
  SaveSuccessOutcome,
} from './settings-types';

export type SettingsProgress = { done: number; total: number };

type SaveTransportOptions = {
  stream: boolean;
  endpoint?: string;
  settingsLinkCommand: () => string;
  onProgress?: (progress: SettingsProgress) => void;
};

function successOutcome(payload: SaveErrorPayload): SaveSuccessOutcome {
  const redirect =
    typeof payload.redirect === "string" && payload.redirect.startsWith("/")
      ? payload.redirect
      : "/settings?__mirador=settings";
  return {
    ok: true,
    redirect,
    action: payload.action === "restart" ? "restart" : "save",
    settings_revision: payload.settings_revision,
    plugins_revision: payload.plugins_revision,
    uploaded:
      payload.uploaded &&
      typeof payload.uploaded === "object" &&
      !Array.isArray(payload.uploaded)
        ? payload.uploaded
        : undefined,
  };
}

function fallbackFailure(
  response: Response,
  settingsLinkCommand: () => string,
): SaveOutcome {
  const message =
    response.status === 404
      ? `设置链接已失效，请重新运行 ${settingsLinkCommand()} 生成新链接。`
      : `保存设置失败（HTTP ${response.status}），请重试。`;
  return { ok: false, payload: { ok: false, error: message, dialog: "confirm" } };
}

function handleParsedPayload(
  payload: SaveErrorPayload | null,
  response: Response,
  streaming: boolean,
  settingsLinkCommand: () => string,
): SaveOutcome {
  if (payload?.ok === true && (streaming || response.ok)) {
    return successOutcome(payload);
  }
  if (payload && typeof payload.error === "string" && payload.error) {
    return { ok: false, payload };
  }
  if (streaming) {
    return {
      ok: false,
      payload: { ok: false, error: "保存设置失败，请重试。", dialog: "confirm" },
    };
  }
  return fallbackFailure(response, settingsLinkCommand);
}

function handleStreamLine(
  line: string,
  onProgress?: (progress: SettingsProgress) => void,
): SaveErrorPayload | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (record.progress && typeof record.progress === "object") {
    const progress = record.progress as Record<string, unknown>;
    if (
      typeof progress.done === "number" &&
      typeof progress.total === "number"
    ) {
      onProgress?.({ done: progress.done, total: progress.total });
    }
    return null;
  }
  if (typeof record.ok === "boolean" || typeof record.error === "string") {
    return record as SaveErrorPayload;
  }
  return null;
}

async function readProgressStream(
  response: Response,
  onProgress?: (progress: SettingsProgress) => void,
): Promise<SaveErrorPayload | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let buffer = "";
  let final: SaveErrorPayload | null = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n");
    while (boundary >= 0) {
      const line = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 1);
      final = handleStreamLine(line, onProgress) ?? final;
      boundary = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    final = handleStreamLine(buffer, onProgress) ?? final;
  }
  return final;
}

/**
 * POST the settings form. The global settings form asks for NDJSON so the
 * confirmation dialog can show real formatter-probe progress (`（3/9）`); every
 * other save, and early errors returned as JSON, keep the existing JSON flow.
 */
export async function postSettingsSave(
  data: FormData,
  options: SaveTransportOptions,
): Promise<SaveOutcome | null> {
  const headers: Record<string, string> = {
    accept: options.stream ? "application/x-ndjson" : "application/json",
  };
  try {
    const response = await fetch(options.endpoint || '/settings?__mirador=settings', {
      method: "POST",
      body: data,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/x-ndjson")) {
      const payload = await readProgressStream(response, options.onProgress);
      return handleParsedPayload(payload, response, true, options.settingsLinkCommand);
    }
    let payload: SaveErrorPayload | null = null;
    try {
      payload = (await response.json()) as SaveErrorPayload;
    } catch {
      payload = null;
    }
    return handleParsedPayload(payload, response, false, options.settingsLinkCommand);
  } catch {
    return {
      ok: false,
      payload: {
        ok: false,
        error: "无法连接设置服务，请检查服务是否仍在运行后重试。",
        dialog: "confirm",
      },
    };
  }
}
