import { X } from "lucide-react";
import type { IdeSettings, IdeTheme, KeymapProfile } from "../bridge/ideClient";

interface SettingsModalProps {
  settings: IdeSettings;
  onUpdate: (next: IdeSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ settings, onUpdate, onClose }: SettingsModalProps) {
  const patch = (partial: Partial<IdeSettings>) => {
    onUpdate({ ...settings, ...partial });
  };

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Configurações do GrandoJ-IDEA"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header git-header">
          <span>CONFIGURAÇÕES DO GRANDOJ-IDEA (Ctrl+,)</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar configurações">
            <X size={14} />
          </button>
        </div>

        <div className="settings-body">
          <label className="setting-row">
            <span>Tema visual</span>
            <select
              value={settings.theme}
              onChange={(e) => patch({ theme: e.target.value as IdeTheme })}
            >
              <option value="grandoj_dark">GrandoJ Islands Dark</option>
              <option value="grandoj_light">GrandoJ Islands Light</option>
              <option value="grandoj_hc">OpenIDEA High Contrast</option>
              <option value="solarized_dark">Solarized Dark</option>
              <option value="solarized_light">Solarized Light</option>
            </select>
          </label>

          <label className="setting-row">
            <span>Perfil de atalhos (Keymap)</span>
            <select
              value={settings.keymap}
              onChange={(e) => patch({ keymap: e.target.value as KeymapProfile })}
            >
              <option value="intellij">IntelliJ</option>
              <option value="vim">Vim</option>
              <option value="hybrid">Híbrido</option>
            </select>
          </label>

          <label className="setting-row">
            <span>Tamanho da fonte</span>
            <input
              type="number"
              min={10}
              max={24}
              value={settings.font_size}
              onChange={(e) => patch({ font_size: Number(e.target.value) || 13 })}
            />
          </label>

          <label className="setting-row">
            <span>Tamanho da tabulação</span>
            <input
              type="number"
              min={2}
              max={8}
              value={settings.tab_size}
              onChange={(e) => patch({ tab_size: Number(e.target.value) || 4 })}
            />
          </label>

          <label className="setting-check">
            <input
              type="checkbox"
              checked={settings.show_line_numbers}
              onChange={(e) => patch({ show_line_numbers: e.target.checked })}
            />
            <span>Exibir números de linha</span>
          </label>

          <label className="setting-check">
            <input
              type="checkbox"
              checked={settings.show_inlay_hints}
              onChange={(e) => patch({ show_inlay_hints: e.target.checked })}
            />
            <span>Exibir Inlay Hints (tipos e nomes de parâmetros inline)</span>
          </label>

          <label className="setting-check">
            <input
              type="checkbox"
              checked={settings.word_wrap}
              onChange={(e) => patch({ word_wrap: e.target.checked })}
            />
            <span>Quebra de linha automática (Word Wrap)</span>
          </label>

          <label className="setting-check">
            <input
              type="checkbox"
              checked={settings.auto_save}
              onChange={(e) => patch({ auto_save: e.target.checked })}
            />
            <span>Salvamento automático (Auto-save)</span>
          </label>

          <label className="setting-check">
            <input
              type="checkbox"
              checked={settings.lite_mode}
              onChange={(e) => patch({ lite_mode: e.target.checked })}
            />
            <span>Modo Lite (menor consumo de memória)</span>
          </label>

          <label className="setting-check">
            <input
              type="checkbox"
              checked={settings.mask_env_values}
              onChange={(e) => patch({ mask_env_values: e.target.checked })}
            />
            <span>Mascarar valores de arquivos .env nas buscas</span>
          </label>
        </div>
      </div>
    </div>
  );
}
