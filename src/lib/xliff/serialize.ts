import { XMLValidator } from 'fast-xml-parser';
import type { TransUnit, XliffDocument, XliffNote, XliffVersion } from './types';

// Serialises the unified model back to a clean, TYPO3-conventional XLIFF string.
// Inner content of <source>/<target> is stored as already entity-encoded XML
// (see parse.ts), so it is embedded verbatim; attribute values and note text are
// escaped here.

export interface SerializeOptions {
	/** String used for one indentation level. Defaults to a tab. */
	indent?: string;
}

/** XML well-formedness check. XMLValidator is marked deprecated in favour of fast-xml-validator,
 *  but that package pulls in a parser that needs Node's Buffer and breaks the webview. */
export function isWellFormed(xml: string): boolean {
	if (XMLValidator.validate(xml) !== true) return false;
	// XMLValidator lets these through: `<` inside an attribute value, `]]>` in text.
	// shortcut: any CDATA section skips the `]]>` check; fine for inline content, which has none after parsing.
	if (/=\s*("[^"]*<|'[^']*<)/.test(xml)) return false;
	return !xml.includes(']]>') || xml.includes('<![CDATA[');
}

// Characters XML 1.0 cannot carry at all (not even as &#..;), plus lone surrogates.
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|\p{Cs}/gu;

const stripInvalid = (v: string) => v.replace(INVALID_XML, '');

/** XLIFF 2.0 represents invalid XML characters as <cp hex="…"/>; 1.2 has no equivalent, so they are dropped. */
function encodeInvalid(v: string, version: XliffVersion): string {
	if (version === '1.2') return stripInvalid(v);
	return v.replace(INVALID_XML, (c) => {
		const cp = c.codePointAt(0)!;
		return cp >= 0xd800 && cp <= 0xdfff ? '' : `<cp hex="${cp.toString(16).toUpperCase().padStart(4, '0')}"/>`;
	});
}

function escAttr(v: string): string {
	// \t, \n, \r as character references, otherwise attribute normalisation turns them into spaces.
	return stripInvalid(v)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/\t/g, '&#9;')
		.replace(/\n/g, '&#10;')
		.replace(/\r/g, '&#13;');
}

function escText(v: string): string {
	// \r as reference: parsers normalise a literal CR (and CRLF) to LF.
	return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
}

function attr(name: string, value: string | undefined): string {
	return value === undefined || value === '' ? '' : ` ${name}="${escAttr(value)}"`;
}

/** Emit a source/target body: raw inline markup verbatim, plain text escaped.
 *  Markup that is no longer well-formed (e.g. edited into `a & b`) is written as text. */
function body(value: string, hasMarkup: boolean | undefined, version: XliffVersion): string {
	if (hasMarkup) {
		const raw = stripInvalid(value).replace(/\r/g, '&#13;');
		if (isWellFormed(`<r>${raw}</r>`)) return raw;
	}
	return encodeInvalid(escText(value), version);
}

/** Whitespace that a reader may only keep under xml:space="preserve". */
const significantWs = (v: string | undefined) => !!v && /[\t\n\r]|^ | $| {2}/.test(v);

/** Explicit xml:space wins; otherwise preserve when the content needs it. */
function xmlSpaceOf(u: TransUnit): string | undefined {
	return u.xmlSpace ?? (significantWs(u.source) || significantWs(u.target) ? 'preserve' : undefined);
}

/** Unknown attributes we can write back safely. Prefixed ones need a declared prefix
 *  (only t3: is declared); XLIFF 2.0 allows unprefixed ones only from its own list. */
function extraAttrs(extra: Record<string, string> | undefined, allowed?: Set<string>): string {
	let a = '';
	for (const [k, v] of Object.entries(extra ?? {})) {
		const prefix = k.includes(':') ? k.split(':')[0] : '';
		if (k === 'xml:space') continue; // written from TransUnit.xmlSpace
		const ok = prefix ? prefix === 't3' || prefix === 'xml' || prefix === 'xmlns' : !allowed || allowed.has(k);
		if (ok) a += attr(k, v);
	}
	return a;
}

const UNIT_ATTRS_20 = new Set(['canResegment', 'translate', 'srcDir', 'trgDir', 'type']);
const FILE_ATTRS_20 = new Set(['canResegment', 'translate', 'srcDir', 'trgDir']);
const priorityAttr = (p: number | undefined) =>
	p !== undefined && Number.isInteger(p) && p >= 1 && p <= 10 ? ` priority="${p}"` : '';

const TYPO3_NS = 'https://typo3.org/schemas/xliff';

function serializeV12(doc: XliffDocument, ind: (level: number) => string): string {
	const isTranslation = !!doc.targetLanguage;
	const lines: string[] = [];
	lines.push('<?xml version="1.0" encoding="UTF-8"?>');
	lines.push(`<xliff version="1.2" xmlns:t3="${TYPO3_NS}">`);

	let fileAttrs = '';
	fileAttrs += attr('source-language', doc.sourceLanguage);
	if (isTranslation) fileAttrs += attr('target-language', doc.targetLanguage);
	fileAttrs += attr('datatype', doc.datatype ?? 'plaintext');
	fileAttrs += attr('original', doc.original);
	fileAttrs += attr('date', doc.date);
	fileAttrs += attr('product-name', doc.productName);
	fileAttrs += extraAttrs(doc.extraFileAttrs);

	lines.push(`${ind(1)}<file${fileAttrs}>`);

	if (doc.headerNotes.length) {
		lines.push(`${ind(2)}<header>`);
		for (const n of doc.headerNotes) lines.push(`${ind(3)}${noteXml12(n)}`);
		lines.push(`${ind(2)}</header>`);
	} else {
		lines.push(`${ind(2)}<header/>`);
	}

	lines.push(`${ind(2)}<body>`);
	for (const u of doc.units) lines.push(...unitXml12(u, isTranslation, ind));
	lines.push(`${ind(2)}</body>`);

	lines.push(`${ind(1)}</file>`);
	lines.push('</xliff>');
	return lines.join('\n') + '\n';
}

function noteXml12(n: XliffNote): string {
	let a = '';
	a += attr('from', n.from);
	a += priorityAttr(n.priority);
	return `<note${a}>${escText(stripInvalid(n.text))}</note>`;
}

function unitXml12(u: TransUnit, isTranslation: boolean, ind: (level: number) => string): string[] {
	const out: string[] = [];
	let a = '';
	a += attr('id', u.id);
	a += attr('resname', u.resname);
	if (u.approved !== undefined) a += ` approved="${u.approved ? 'yes' : 'no'}"`;
	a += attr('xml:space', xmlSpaceOf(u));
	a += extraAttrs(u.extraAttrs);

	out.push(`${ind(3)}<trans-unit${a}>`);
	out.push(`${ind(4)}<source>${body(u.source, u.sourceHasMarkup, '1.2')}</source>`);
	if (isTranslation && u.target !== undefined) {
		const stateAttr = u.state ? ` state="${escAttr(u.state)}"` : '';
		out.push(`${ind(4)}<target${stateAttr}>${body(u.target, u.targetHasMarkup, '1.2')}</target>`);
	}
	for (const n of u.notes) out.push(`${ind(4)}${noteXml12(n)}`);
	out.push(`${ind(3)}</trans-unit>`);
	return out;
}

function serializeV20(doc: XliffDocument, ind: (level: number) => string): string {
	const isTranslation = !!doc.targetLanguage;
	const lines: string[] = [];
	lines.push('<?xml version="1.0" encoding="UTF-8"?>');
	let rootAttrs = `xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0"`;
	// Declare t3: only when an attribute needs it (e.g. after converting from 1.2).
	const usesT3 = [doc.extraFileAttrs, ...doc.units.map((u) => u.extraAttrs)].some((x) =>
		Object.keys(x ?? {}).some((k) => k.startsWith('t3:'))
	);
	if (usesT3) rootAttrs += ` xmlns:t3="${TYPO3_NS}"`;
	rootAttrs += ` srcLang="${escAttr(doc.sourceLanguage)}"`;
	if (isTranslation) rootAttrs += ` trgLang="${escAttr(doc.targetLanguage!)}"`;
	lines.push(`<xliff ${rootAttrs}>`);

	let fileAttrs = '';
	fileAttrs += attr('id', doc.fileId ?? 'f1');
	fileAttrs += attr('original', doc.original);
	fileAttrs += extraAttrs(doc.extraFileAttrs, FILE_ATTRS_20);
	lines.push(`${ind(1)}<file${fileAttrs}>`);

	if (doc.headerNotes.length) {
		lines.push(`${ind(2)}<notes>`);
		for (const n of doc.headerNotes) lines.push(`${ind(3)}${noteXml20(n)}`);
		lines.push(`${ind(2)}</notes>`);
	}

	for (const u of doc.units) lines.push(...unitXml20(u, isTranslation, ind));
	// <file> needs at least one <unit> or <group>; an empty <group> is valid and holds no entries.
	if (!doc.units.length) lines.push(`${ind(2)}<group id="empty"/>`);

	lines.push(`${ind(1)}</file>`);
	lines.push('</xliff>');
	return lines.join('\n') + '\n';
}

function noteXml20(n: XliffNote): string {
	let a = '';
	a += attr('category', n.category);
	a += attr('appliesTo', n.appliesTo);
	a += priorityAttr(n.priority);
	return `<note${a}>${escText(stripInvalid(n.text))}</note>`;
}

function unitXml20(u: TransUnit, isTranslation: boolean, ind: (level: number) => string): string[] {
	const out: string[] = [];
	let a = '';
	a += attr('id', u.id);
	a += attr('name', u.resname);
	a += attr('xml:space', xmlSpaceOf(u));
	a += extraAttrs(u.extraAttrs, UNIT_ATTRS_20);
	out.push(`${ind(2)}<unit${a}>`);

	if (u.notes.length) {
		out.push(`${ind(3)}<notes>`);
		for (const n of u.notes) out.push(`${ind(4)}${noteXml20(n)}`);
		out.push(`${ind(3)}</notes>`);
	}

	const stateAttr = isTranslation && u.state ? ` state="${escAttr(u.state)}"` : '';
	out.push(`${ind(3)}<segment${stateAttr}>`);
	out.push(`${ind(4)}<source>${body(u.source, u.sourceHasMarkup, '2.0')}</source>`);
	if (isTranslation && u.target !== undefined) {
		out.push(`${ind(4)}<target>${body(u.target, u.targetHasMarkup, '2.0')}</target>`);
	}
	out.push(`${ind(3)}</segment>`);
	out.push(`${ind(2)}</unit>`);
	return out;
}

export function serializeXliff(doc: XliffDocument, options: SerializeOptions = {}): string {
	const unit = options.indent ?? '\t';
	const ind = (level: number) => unit.repeat(level);
	return doc.version === '2.0' ? serializeV20(doc, ind) : serializeV12(doc, ind);
}
