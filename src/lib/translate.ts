import { invoke } from '@tauri-apps/api/core';
import { settings } from './settings';

export type Translator = 'deepl' | 'ollama' | 'apple';

export const TRANSLATOR_LABEL: Record<Translator, string> = {
	deepl: 'DeepL',
	ollama: 'Ollama',
	apple: 'Apple Intelligence'
};

/** Texts per request: DeepL takes up to 50; local models answer one by one, so small
 *  batches let finished entries show up while the rest is still running. */
export const BATCH: Record<Translator, number> = { deepl: 50, ollama: 5, apple: 5 };

/** TYPO3 language key → DeepL code. DeepL wants a region for English/Portuguese targets
 *  and only the base language as source; other regional keys (de_AT) fall back to the base. */
export function deeplLang(lang: string, as: 'source' | 'target'): string {
	const [base, region = ''] = lang.toLowerCase().split(/[_-]/);
	if (as === 'source') return base.toUpperCase();
	if (base === 'en') return region === 'us' ? 'EN-US' : 'EN-GB';
	if (base === 'pt') return region === 'br' ? 'PT-BR' : 'PT-PT';
	if (base === 'zh') return region === 'tw' || region === 'hant' ? 'ZH-HANT' : 'ZH-HANS';
	return base.toUpperCase();
}

/** English name of a TYPO3 language key for prompts ("de_AT" → "German (Austria)"). */
export function languageName(lang: string): string {
	try {
		return new Intl.DisplayNames(['en'], { type: 'language' }).of(lang.replace('_', '-')) ?? lang;
	} catch {
		return lang;
	}
}

/** System prompt for the local models. */
export function llmInstructions(source: string, target: string, markup: boolean): string {
	return [
		`You translate user interface texts of a website (TYPO3 CMS) from ${languageName(source)} to ${languageName(target)}.`,
		'Reply with the translation only: no quotes, no explanations, no notes.',
		'Keep line breaks, placeholders such as %s, %d, %1$s, {name}, ###MARKER###, and HTML entities exactly as they are.',
		markup ? 'The text contains XML tags: keep every tag and attribute unchanged and translate only the text between them.' : ''
	]
		.filter(Boolean)
		.join(' ');
}

/** Tidy a model's answer: drop reasoning blocks and wrapping quotes, keep the source's outer
 *  whitespace, and escape a bare `&` in markup (models often write it raw). */
export function cleanLlmOutput(answer: string, source: string, markup: boolean): string {
	let t = answer.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
	if (/^(["“„']).*(["”“'])$/s.test(t) && !/^["“„']/.test(source.trim())) t = t.slice(1, -1).trim();
	if (markup) t = t.replace(/&(?!#?\w+;)/g, '&amp;');
	const lead = source.match(/^\s*/)![0];
	const trail = source.match(/\s*$/)![0];
	return lead + t + trail;
}

/** Translate one batch of texts with the provider chosen in Settings. */
export async function translateBatch(texts: string[], source: string, target: string, markup: boolean): Promise<string[]> {
	const provider = settings.translator;
	if (provider === 'deepl') {
		return invoke<string[]>('deepl_translate', {
			apiKey: settings.deeplApiKey,
			texts,
			sourceLang: deeplLang(source, 'source'),
			targetLang: deeplLang(target, 'target'),
			xml: markup
		});
	}
	const instructions = llmInstructions(source, target, markup);
	const answers =
		provider === 'ollama'
			? await invoke<string[]>('ollama_translate', { url: settings.ollamaUrl, model: settings.ollamaModel, instructions, texts })
			: await invoke<string[]>('apple_ai_translate', { instructions, texts });
	return answers.map((a, i) => cleanLlmOutput(a, texts[i], markup));
}

/** What is missing before the chosen provider can run, or null when it is ready. */
export function translatorProblem(): string | null {
	if (settings.translator === 'deepl' && !settings.deeplApiKey) return 'Add your DeepL API key in Settings (⌘,)';
	if (settings.translator === 'ollama' && !settings.ollamaModel) return 'Choose an Ollama model in Settings (⌘,)';
	return null;
}

export const ollamaModels = (url: string) => invoke<string[]>('ollama_models', { url });
export const appleAiStatus = () => invoke<void>('apple_ai_status');
