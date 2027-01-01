/** Shared payload types between settings transport, save and dialog modules. */

export type SaveErrorPayload = {
  ok?: boolean;
  error?: string;
  field?: string | null;
  errors?: Array<{ field?: string | null; message?: string }>;
  dialog?: string;
  action?: string;
  redirect?: string;
  settings_revision?: string;
  plugins_revision?: string;
  uploaded?: Record<string, string>;
};

export type SaveOutcome =
  | {
      ok: true;
      redirect: string;
      action?: string;
      settings_revision?: string;
      plugins_revision?: string;
      uploaded?: Record<string, string>;
    }
  | { ok: false; payload: SaveErrorPayload };

export type SaveSuccessOutcome = Extract<SaveOutcome, { ok: true }>;
