import { proxy } from 'valtio';
import type { Translator } from './translate';

// Persisted user settings and recent-projects list (stored in localStorage,
// which survives across launches inside the Tauri webview).

export type IndentStyle = 'tab' | 'space';

export interface RecentEntry {
	/** Absolute path to the folder (project) or file. */
	path: string;
	/** Display name (last path segment). */
	name: string;
	kind: 'project' | 'file';
	/** Epoch millis of last open. */
	at: number;
}

const SETTINGS_KEY = 't3lang.settings.v1';
const RECENT_KEY = 't3lang.recent.v1';
const MAX_RECENT = 12;

function hasStorage(): boolean {
	return typeof window !== 'undefined' && !!window.localStorage;
}

interface PersistedSettings {
	indentStyle: IndentStyle;
	indentSize: number;
	sortOnSave: boolean;
	deeplApiKey?: string;
	translator?: Translator;
	ollamaUrl?: string;
	ollamaModel?: string;
}

class Settings {
	indentStyle: IndentStyle = 'tab';
	indentSize = 2;
	/** Sort entries alphabetically by key whenever a catalog is saved. */
	sortOnSave = false;
	/** DeepL API key; free-plan keys end in ":fx". */
	deeplApiKey = '';
	/** Machine translation backend used by the Translate button. */
	translator: Translator = 'deepl';
	ollamaUrl = 'http://localhost:11434';
	ollamaModel = '';
	recents: RecentEntry[] = [];

	constructor() {
		if (!hasStorage()) return;
		try {
			const raw = localStorage.getItem(SETTINGS_KEY);
			if (raw) {
				const s = JSON.parse(raw) as Partial<PersistedSettings>;
				if (s.indentStyle === 'tab' || s.indentStyle === 'space') this.indentStyle = s.indentStyle;
				if (typeof s.indentSize === 'number') this.indentSize = s.indentSize;
				if (typeof s.sortOnSave === 'boolean') this.sortOnSave = s.sortOnSave;
				if (typeof s.deeplApiKey === 'string') this.deeplApiKey = s.deeplApiKey;
				if (s.translator === 'deepl' || s.translator === 'ollama' || s.translator === 'apple') this.translator = s.translator;
				if (typeof s.ollamaUrl === 'string' && s.ollamaUrl) this.ollamaUrl = s.ollamaUrl;
				if (typeof s.ollamaModel === 'string') this.ollamaModel = s.ollamaModel;
			}
		} catch {
			/* ignore */
		}
		try {
			const raw = localStorage.getItem(RECENT_KEY);
			if (raw) this.recents = JSON.parse(raw) as RecentEntry[];
		} catch {
			/* ignore */
		}
	}

	/** One indentation level as a literal string for the serializer. */
	get indentUnit(): string {
		return this.indentStyle === 'tab' ? '\t' : ' '.repeat(this.indentSize);
	}

	setIndentStyle(style: IndentStyle) {
		this.indentStyle = style;
		this.persistSettings();
	}

	setIndentSize(size: number) {
		this.indentSize = size;
		this.persistSettings();
	}

	setSortOnSave(on: boolean) {
		this.sortOnSave = on;
		this.persistSettings();
	}

	setDeeplApiKey(key: string) {
		this.deeplApiKey = key.trim();
		this.persistSettings();
	}

	setTranslator(t: Translator) {
		this.translator = t;
		this.persistSettings();
	}

	setOllama(url: string, model: string) {
		this.ollamaUrl = url.trim() || 'http://localhost:11434';
		this.ollamaModel = model;
		this.persistSettings();
	}

	private persistSettings() {
		if (!hasStorage()) return;
		const data: PersistedSettings = {
			indentStyle: this.indentStyle,
			indentSize: this.indentSize,
			sortOnSave: this.sortOnSave,
			deeplApiKey: this.deeplApiKey || undefined,
			translator: this.translator,
			ollamaUrl: this.ollamaUrl,
			ollamaModel: this.ollamaModel || undefined
		};
		localStorage.setItem(SETTINGS_KEY, JSON.stringify(data));
	}

	addRecent(path: string, kind: 'project' | 'file') {
		const name = path.split('/').filter(Boolean).pop() ?? path;
		const entry: RecentEntry = { path, name, kind, at: Date.now() };
		this.recents = [entry, ...this.recents.filter((r) => r.path !== path)].slice(0, MAX_RECENT);
		this.persistRecents();
	}

	removeRecent(path: string) {
		this.recents = this.recents.filter((r) => r.path !== path);
		this.persistRecents();
	}

	clearRecents() {
		this.recents = [];
		this.persistRecents();
	}

	private persistRecents() {
		if (!hasStorage()) return;
		localStorage.setItem(RECENT_KEY, JSON.stringify(this.recents));
	}
}

export const settings = proxy(new Settings());
