import { invoke } from '@tauri-apps/api/core';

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

const BATCH = 50; // DeepL accepts at most 50 texts per request

/** Translate texts in batches; `xml` keeps inline XLIFF markup intact. */
export async function deeplTranslate(apiKey: string, texts: string[], source: string, target: string, xml: boolean): Promise<string[]> {
	const out: string[] = [];
	for (let i = 0; i < texts.length; i += BATCH) {
		out.push(
			...(await invoke<string[]>('deepl_translate', {
				apiKey,
				texts: texts.slice(i, i + BATCH),
				sourceLang: deeplLang(source, 'source'),
				targetLang: deeplLang(target, 'target'),
				xml
			}))
		);
	}
	return out;
}
