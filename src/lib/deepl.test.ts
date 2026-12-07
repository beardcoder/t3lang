import { expect, test } from 'bun:test';
import { deeplLang } from './deepl';

test('maps TYPO3 language keys to DeepL codes', () => {
	expect(deeplLang('en', 'source')).toBe('EN');
	expect(deeplLang('de', 'target')).toBe('DE');
	expect(deeplLang('en', 'target')).toBe('EN-GB');
	expect(deeplLang('en_US', 'target')).toBe('EN-US');
	expect(deeplLang('pt_BR', 'target')).toBe('PT-BR');
	expect(deeplLang('pt', 'target')).toBe('PT-PT');
	expect(deeplLang('zh', 'target')).toBe('ZH-HANS');
	expect(deeplLang('de_AT', 'target')).toBe('DE');
	expect(deeplLang('pt_BR', 'source')).toBe('PT');
});
