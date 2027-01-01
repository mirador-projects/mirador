import { DATA_ATTRS, attrSelector } from '../contracts/dom';
// 监听范围：仅本机 / 对外开放 / 自定义地址。 The host input is always the
// submitted value; this control only toggles the custom input and mirrors the
// radio choice into the host field. No-JS fallback is not supported.

const PRESETS = new Set(["127.0.0.1", "0.0.0.0"]);

export function bindHostControl(form: HTMLFormElement | null): void {
  const field = form?.querySelector<HTMLElement>(attrSelector(DATA_ATTRS.hostField));
  const host = field?.querySelector<HTMLInputElement>('input[name="host"]');
  const custom = field?.querySelector<HTMLElement>(attrSelector(DATA_ATTRS.hostCustom));
  const radios = Array.from(
    field?.querySelectorAll<HTMLInputElement>('input[name="host_choice"]') ?? [],
  );
  if (!field || !host || !custom || radios.length === 0) return;
  const selected = (): string =>
    radios.find((radio) => radio.checked)?.value ?? "custom";
  const syncVisibility = (): boolean => {
    const customMode = selected() === "custom";
    custom.hidden = !customMode;
    return customMode;
  };
  for (const radio of radios) {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      if (radio.value === "custom") {
        // A preset value is not a custom address; start the custom input empty.
        if (PRESETS.has(host.value) || host.value === "") host.value = "";
      } else {
        host.value = radio.value;
      }
      custom.hidden = radio.value !== "custom";
      host.dispatchEvent(new Event("input", { bubbles: true }));
      if (radio.value === "custom") host.focus();
    });
  }
  const customMode = syncVisibility();
  if (customMode && PRESETS.has(host.value)) host.value = "";
  if (!customMode && host.value !== selected()) host.value = selected();
}
