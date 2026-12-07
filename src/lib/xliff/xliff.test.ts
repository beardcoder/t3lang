import { describe, expect, test } from 'bun:test';
import { parseXliff } from './parse';
import { isWellFormed, serializeXliff } from './serialize';
import type { XliffDocument, XliffVersion } from './types';

const tricky = [
	'Line 1\nLine 2\n\n  indented',
	'Windows\r\nline end',
	'tab\there, trailing ',
	' leading and  double',
	`Amp & lt < gt > "dq" 'sq'`,
	'<b>not markup</b> & stuff',
	'Ümläut é € 😀  nbsp',
	'Ctrl\u0003char\u000Bvt'
];

function doc(version: XliffVersion): XliffDocument {
	return {
		version,
		sourceLanguage: 'en',
		targetLanguage: 'de',
		units: tricky.map((v, i) => ({ id: `u${i}`, source: v, target: v, state: version === '2.0' ? 'final' : 'translated', notes: [] })),
		headerNotes: []
	};
}

// What survives: everything except XML-invalid control chars (1.2 drops them, 2.0 writes <cp/>).
const expected = (v: string, version: XliffVersion) =>
	version === '1.2' ? v.replace(/[\u0003\u000B]/g, '') : v.replace('\u0003', '<cp hex="0003"/>').replace('\u000B', '<cp hex="000B"/>');

for (const version of ['1.2', '2.0'] as const) {
	describe(`XLIFF ${version}`, () => {
		const xml = serializeXliff(doc(version));

		test('output is well-formed XML', () => {
			expect(isWellFormed(xml)).toBe(true);
		});

		test('multiline and special characters round-trip', () => {
			const back = parseXliff(xml);
			back.units.forEach((u, i) => {
				expect(u.source).toBe(expected(tricky[i], version));
				expect(u.target).toBe(expected(tricky[i], version));
			});
		});

		test('significant whitespace gets xml:space="preserve"', () => {
			const tag = version === '2.0' ? 'unit' : 'trans-unit';
			expect(xml).toContain(`<${tag} id="u0" xml:space="preserve">`);
			expect(xml).toContain(`<${tag} id="u4">`);
		});
	});
}

test('XLIFF 2.0 keeps inline markup and xml:space', () => {
	const xml = `<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="de"><file id="f1">
<unit id="a" xml:space="preserve"><segment state="final"><source>Hi <pc id="1">x &amp; y</pc></source><target>Hallo <pc id="1">x</pc></target></segment></unit>
</file></xliff>`;
	const d = parseXliff(xml);
	expect(d.units[0].xmlSpace).toBe('preserve');
	expect(d.units[0].extraAttrs).toBeUndefined();
	const out = serializeXliff(d);
	expect(out).toContain('<unit id="a" xml:space="preserve">');
	expect(out).toContain('<source>Hi <pc id="1">x &amp; y</pc></source>');
});

test('broken markup is written as escaped text', () => {
	const d = doc('2.0');
	d.units = [{ id: 'a', source: 'a <b>bold & co', sourceHasMarkup: true, notes: [] }];
	const out = serializeXliff(d);
	expect(out).toContain('<source>a &lt;b&gt;bold &amp; co</source>');
	expect(isWellFormed(out)).toBe(true);
});

test('XLIFF 2.0 drops attributes the schema does not allow', () => {
	const d = doc('2.0');
	d.units = [{ id: 'a', source: 'x', notes: [], extraAttrs: { maxwidth: '10', translate: 'no', 't3:foo': 'bar', 'x:y': 'z' } }];
	const out = serializeXliff(d);
	expect(out).toContain('<unit id="a" translate="no" t3:foo="bar">');
	expect(out).toContain('xmlns:t3=');
});

test('file-level notes and attributes survive a round-trip', () => {
	const xml = `<xliff version="1.2" xmlns:t3="https://typo3.org/schemas/xliff"><file source-language="en" datatype="plaintext" original="x" t3:id="42"><header><note from="dev">keep me</note></header><body/></file></xliff>`;
	const out = serializeXliff(parseXliff(xml));
	expect(out).toContain('t3:id="42"');
	expect(out).toContain('<note from="dev">keep me</note>');
});

test('empty XLIFF 2.0 file stays schema-valid and parses to no entries', () => {
	const d = doc('2.0');
	d.units = [];
	const out = serializeXliff(d);
	expect(out).toContain('<group id="empty"/>');
	expect(parseXliff(out).units).toEqual([]);
});

// Validates against the official XSD when it is available (see XLIFF_XSD).
const xsd = process.env.XLIFF_XSD;
test.skipIf(!xsd)('XLIFF 2.0 output validates against xliff_core_2.0.xsd', async () => {
	const file = `${process.env.TMPDIR ?? '/tmp'}/t3lang-xsd-test.xlf`;
	const empty = { ...doc('2.0'), units: [], headerNotes: [{ text: 'file note', category: 'x' }] };
	for (const d of [doc('2.0'), empty]) {
		await Bun.write(file, serializeXliff(d));
		const r = Bun.spawnSync(['xmllint', '--noout', '--schema', xsd!, file]);
		expect(r.stderr.toString()).toContain('validates');
	}
});
