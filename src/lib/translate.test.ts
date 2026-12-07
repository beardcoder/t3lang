import { expect, test } from 'bun:test';
import { cleanLlmOutput, deeplLang, languageName, llmInstructions } from './translate';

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

test('names languages for prompts', () => {
	expect(languageName('de')).toBe('German');
	expect(languageName('pt_BR')).toBe('Brazilian Portuguese');
	expect(llmInstructions('en', 'fr', false)).toContain('from English to French');
});

test('cleans model answers', () => {
	expect(cleanLlmOutput('<think>hmm</think>\n"Hallo Welt"\n', 'Hello world', false)).toBe('Hallo Welt');
	expect(cleanLlmOutput('"Zitat"', '"Quote"', false)).toBe('"Zitat"');
	expect(cleanLlmOutput('Hallo\nWelt', ' Hello\nworld ', false)).toBe(' Hallo\nWelt ');
	expect(cleanLlmOutput('<pc id="1">A & B</pc> &amp; &#10;', '<pc id="1">A &amp; B</pc>', true)).toBe('<pc id="1">A &amp; B</pc> &amp; &#10;');
});
