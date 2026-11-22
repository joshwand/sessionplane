// Browser fixture for the shared model combobox in both hosts: the composer
// footer (toolbar variant beside native select pills) and a settings form field.
// Query params: ?theme=light, ?open=toolbar|field|reported|shortlist.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ModelCombobox, type ModelComboboxItem } from '../src/ModelCombobox.js';
import '../src/style.css';
import '../src/settings.css';

const params = new URLSearchParams(window.location.search);
const light = params.get('theme') === 'light';
const open = params.get('open');
const dark = '--vscode-editor-background:#1f1f1f;--vscode-editor-foreground:#cccccc;--vscode-foreground:#cccccc;--vscode-panel-border:#2b2b2b;--vscode-descriptionForeground:#9d9d9d;--vscode-input-background:#313131;--vscode-input-foreground:#cccccc;--vscode-input-border:#3c3c3c;--vscode-input-placeholderForeground:#989898;--vscode-dropdown-background:#313131;--vscode-dropdown-foreground:#cccccc;--vscode-dropdown-border:#3c3c3c;--vscode-button-secondaryBackground:#313131;--vscode-button-secondaryForeground:#cccccc;--vscode-button-secondaryHoverBackground:#3c3c3c;--vscode-sideBar-background:#181818;--vscode-editorWidget-background:#202020;--vscode-quickInput-background:#222222;--vscode-widget-border:#313131;--vscode-widget-shadow:rgba(0,0,0,0.36);--vscode-list-hoverBackground:#2a2d2e;--vscode-list-activeSelectionBackground:#04395e;--vscode-list-activeSelectionForeground:#ffffff;--vscode-quickInput-list-focusBackground:#04395e;--vscode-focusBorder:#0078d4;--vscode-charts-blue:#3794ff;--vscode-charts-green:#89d185;--vscode-charts-yellow:#cca700;--vscode-charts-red:#f14c4c;--vscode-charts-purple:#b180d7;--vscode-charts-orange:#d18616';
const lightVars = '--vscode-editor-background:#ffffff;--vscode-editor-foreground:#3b3b3b;--vscode-foreground:#3b3b3b;--vscode-panel-border:#e5e5e5;--vscode-descriptionForeground:#717171;--vscode-input-background:#ffffff;--vscode-input-foreground:#3b3b3b;--vscode-input-border:#cecece;--vscode-input-placeholderForeground:#767676;--vscode-dropdown-background:#ffffff;--vscode-dropdown-foreground:#3b3b3b;--vscode-dropdown-border:#cecece;--vscode-button-secondaryBackground:#e5e5e5;--vscode-button-secondaryForeground:#3b3b3b;--vscode-button-secondaryHoverBackground:#d6d6d6;--vscode-sideBar-background:#f8f8f8;--vscode-editorWidget-background:#f8f8f8;--vscode-quickInput-background:#f8f8f8;--vscode-widget-border:#c8c8c8;--vscode-widget-shadow:rgba(0,0,0,0.16);--vscode-list-hoverBackground:#e8e8e8;--vscode-list-activeSelectionBackground:#d6ebff;--vscode-list-activeSelectionForeground:#000000;--vscode-quickInput-list-focusBackground:#d6ebff;--vscode-focusBorder:#005fb8;--vscode-charts-blue:#1a85ff;--vscode-charts-green:#388a34;--vscode-charts-yellow:#bf8803;--vscode-charts-red:#e51400;--vscode-charts-purple:#652d90;--vscode-charts-orange:#d18616';
document.documentElement.style.cssText = `${light ? lightVars : dark};--vscode-font-size:13px;--vscode-font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;--vscode-editor-font-family:Menlo,monospace`;
document.body.style.cssText = `margin:0;padding:16px;font:13px var(--vscode-font-family);background:${light ? '#ffffff' : '#1f1f1f'};color:${light ? '#3b3b3b' : '#cccccc'}`;

const items: ModelComboboxItem[] = [
  { id: 'claude-opus-4-1', displayName: 'Claude Opus 4.1', contextLength: 200000, pricing: { inputPerMillionTokens: 15, outputPerMillionTokens: 75 } },
  { id: 'claude-sonnet-4', displayName: 'Claude Sonnet 4', contextLength: 1000000, pricing: { inputPerMillionTokens: 3, outputPerMillionTokens: 15 } },
  { id: 'anthropic/claude-haiku-3.5', displayName: 'Claude Haiku 3.5', contextLength: 200000 },
  { id: 'plain-model-id' },
  { id: 'openrouter/some-vendor/an-extremely-long-model-identifier-that-keeps-going-and-going', displayName: 'A very long display name for a model that should truncate with an ellipsis', contextLength: 128000, pricing: { inputPerMillionTokens: 0.5, outputPerMillionTokens: 1.5 } },
  { id: 'gpt-5-mini', displayName: 'GPT-5 mini', pricing: { inputPerMillionTokens: 0.25, outputPerMillionTokens: 2 } },
  ...Array.from({ length: 40 }, (_, i) => ({ id: `vendor/model-${i + 1}`, displayName: `Vendor Model ${i + 1}`, contextLength: 32000 * (i + 1) })),
];

const reportedItems: ModelComboboxItem[] = [
  { id: 'default', displayName: 'Default (recommended)' },
  { id: 'opus', displayName: 'Opus 5.5' },
  { id: 'fable', displayName: 'Fable 5.2' },
  { id: 'sonnet', displayName: 'Sonnet 5.5' },
  { id: 'haiku', displayName: 'Haiku 5.5' },
];

const shortlistRecents = ['claude-opus-4-1', 'gpt-5-mini', 'saved-removed-model'];

function Fixture(): JSX.Element {
  const [shortlistValue, setShortlistValue] = useState('claude-sonnet-4');
  const [starred, setStarred] = useState<string[]>(['claude-haiku-3.5', 'vendor/model-7']);
  const [toolbarValue, setToolbarValue] = useState('claude-sonnet-4');
  const [fieldValue, setFieldValue] = useState('saved-manual-id');
  const [reportedValue, setReportedValue] = useState('claude-opus-5-5');
  return <>
    <div style={{ width: 560, height: open === 'toolbar' ? 420 : 'auto', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', background: 'var(--vscode-sideBar-background)', border: '1px solid var(--vscode-panel-border)', padding: 8, marginBottom: 24 }}>
      <div className="composer-footer" style={{ position: 'relative' }}>
        <div className="toolbar-pickers">
          <ModelCombobox id="model-select" variant="toolbar" placement="above" label="Model" items={items} value={toolbarValue} onSelect={setToolbarValue} />
          <select aria-label="Permissions"><option>Ask before edits</option><option>Auto-accept edits</option></select>
          <select aria-label="Profile"><option>Anthropic</option><option>OpenRouter</option></select>
        </div>
      </div>
    </div>
    <div style={{ width: 560, height: open === 'shortlist' ? 300 : 'auto', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', background: 'var(--vscode-sideBar-background)', border: '1px solid var(--vscode-panel-border)', padding: 8, marginBottom: 24 }}>
      <div className="composer-footer" style={{ position: 'relative' }}>
        <div className="toolbar-pickers">
          <ModelCombobox id="shortlist-select" variant="toolbar" placement="above" label="Model" items={items} value={shortlistValue} onSelect={setShortlistValue}
            starred={starred} onToggleStar={(id, on) => setStarred(prev => on ? [...prev, id] : prev.filter(x => x !== id))}
            shortlistIds={[shortlistValue, ...starred, ...shortlistRecents]} />
          <select aria-label="Permissions"><option>Ask before edits</option></select>
        </div>
      </div>
    </div>
    <div style={{ width: 400, height: open === 'reported' ? 260 : 'auto', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', background: 'var(--vscode-sideBar-background)', border: '1px solid var(--vscode-panel-border)', padding: 8, marginBottom: 24 }}>
      <div className="composer-footer" style={{ position: 'relative' }}>
        <div className="toolbar-pickers">
          <ModelCombobox id="reported-select" variant="toolbar" placement="above" label="Model" items={reportedItems} value={reportedValue} onSelect={setReportedValue} />
          <select aria-label="Mode"><option>Auto</option></select>
        </div>
      </div>
    </div>
    <div style={{ width: 460 }} className="field">
      <label htmlFor="field-model" style={{ display: 'block', marginBottom: 4 }}>Default model</label>
      <ModelCombobox id="field-model" variant="field" label="Default model" items={items} value={fieldValue} onSelect={setFieldValue}
        emptyOption={{ label: 'Use default model', selectable: true }} missingLabel="saved/manual ID" />
    </div>
  </>;
}

createRoot(document.getElementById('root')!).render(<Fixture />);

if (open !== null) {
  window.setTimeout(() => console.log(JSON.stringify([...document.querySelectorAll('.model-combobox-name, .model-combobox-id, .model-combobox-input')].slice(0, 3).map(e => [e.className, getComputedStyle(e).fontFamily, getComputedStyle(e).fontSize]))), 400);
  window.setTimeout(() => (document.getElementById(open === 'toolbar' ? 'model-select' : open === 'reported' ? 'reported-select' : open === 'shortlist' ? 'shortlist-select' : 'field-model') as HTMLButtonElement | null)?.click(), 100);
}
