import { useEffect, useState } from 'react';
import { useSnapshot } from 'valtio';
import { settings } from '../lib/settings';
import { installCli } from '../lib/tauri';
import { appleAiStatus, ollamaModels, TRANSLATOR_LABEL, type Translator } from '../lib/translate';
import { cx } from '../lib/hooks';
import { Modal } from './Modal';
import { Icon } from './Icon';
import s from './SettingsModal.module.css';

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
	const snap = useSnapshot(settings);
	const [cliState, setCliState] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
	const [cliMessage, setCliMessage] = useState('');
	// Local AI: installed Ollama models (null while loading) and the last connection problem.
	const [models, setModels] = useState<string[] | null>(null);
	const [aiError, setAiError] = useState('');

	useEffect(() => {
		if (!open || snap.translator === 'deepl') return;
		setModels(null);
		setAiError('');
		const check = snap.translator === 'ollama' ? ollamaModels(snap.ollamaUrl) : appleAiStatus().then(() => []);
		check.then(setModels, (e) => {
			setModels([]);
			setAiError(String(e));
		});
	}, [open, snap.translator, snap.ollamaUrl]);

	async function doInstallCli() {
		setCliState('working');
		try {
			setCliMessage(await installCli());
			setCliState('done');
		} catch (e) {
			setCliMessage(String(e));
			setCliState('error');
		}
	}

	// Live preview of the chosen indentation.
	const preview = [
		'<trans-unit id="example">',
		`${snap.indentUnit}<source>Hello</source>`,
		`${snap.indentUnit}<target>Hallo</target>`,
		'</trans-unit>'
	].join('\n');

	return (
		<Modal
			open={open}
			onClose={onClose}
			title="Settings"
			footer={
				<button className="mac-btn mac-btn-primary" onClick={onClose}>
					Done
				</button>
			}
		>
			<section className={s.section}>
				<h3>Indentation</h3>
				<p className={s.hint}>
					How saved <code>.xlf</code> files are indented.
				</p>
				<div className={s.seg}>
					<button className={cx(snap.indentStyle === 'tab' && s.active)} onClick={() => settings.setIndentStyle('tab')}>
						Tabs
					</button>
					<button className={cx(snap.indentStyle === 'space' && s.active)} onClick={() => settings.setIndentStyle('space')}>
						Spaces
					</button>
				</div>
				{snap.indentStyle === 'space' && (
					<div className={s.sizes}>
						{[2, 4, 8].map((n) => (
							<button key={n} className={cx(s.size, snap.indentSize === n && s.active)} onClick={() => settings.setIndentSize(n)}>
								{n}
							</button>
						))}
					</div>
				)}
				<pre className={s.preview}>{preview}</pre>
			</section>

			<section className={s.section}>
				<h3>Entry order</h3>
				<p className={s.hint}>
					Keep entries sorted alphabetically by key. Sorting on save overrides manual drag &amp; drop order.
				</p>
				<div className={s.seg}>
					<button className={cx(!snap.sortOnSave && s.active)} onClick={() => settings.setSortOnSave(false)}>
						Keep order
					</button>
					<button className={cx(snap.sortOnSave && s.active)} onClick={() => settings.setSortOnSave(true)}>
						Sort by key on save
					</button>
				</div>
			</section>

			<section className={s.section}>
				<h3>Machine translation</h3>
				<p className={s.hint}>
					Used by <b>Translate</b> in the bar that appears when entries are selected.
				</p>
				<div className={s.seg}>
					{(Object.keys(TRANSLATOR_LABEL) as Translator[]).map((t) => (
						<button key={t} className={cx(snap.translator === t && s.active)} onClick={() => settings.setTranslator(t)}>
							{TRANSLATOR_LABEL[t]}
						</button>
					))}
				</div>

				{snap.translator === 'deepl' && (
					<>
						<input
							className="mac-input"
							type="password"
							aria-label="DeepL API key"
							placeholder="DeepL API key"
							autoComplete="off"
							spellCheck={false}
							defaultValue={snap.deeplApiKey}
							onChange={(e) => settings.setDeeplApiKey(e.target.value)}
						/>
						<p className={s.hint}>
							Free-plan keys end in <code>:fx</code>. Stored unencrypted on this computer.
						</p>
					</>
				)}

				{snap.translator === 'ollama' && (
					<>
						<input
							className="mac-input"
							aria-label="Ollama URL"
							placeholder="http://localhost:11434"
							spellCheck={false}
							defaultValue={snap.ollamaUrl}
							onBlur={(e) => settings.setOllama(e.target.value, settings.ollamaModel)}
						/>
						<select
							className="mac-input"
							aria-label="Ollama model"
							value={snap.ollamaModel}
							onChange={(e) => settings.setOllama(settings.ollamaUrl, e.target.value)}
						>
							<option value="">{models === null ? 'Loading models…' : 'Choose a model'}</option>
							{/* keep a saved model selectable even when Ollama is not running */}
							{[...new Set([...(models ?? []), ...(snap.ollamaModel ? [snap.ollamaModel] : [])])].map((m) => (
								<option key={m} value={m}>
									{m}
								</option>
							))}
						</select>
						{aiError ? <p className={s.err}>{aiError}</p> : <p className={s.hint}>Runs locally; nothing leaves this computer.</p>}
					</>
				)}

				{snap.translator === 'apple' &&
					(aiError ? (
						<p className={s.err}>{aiError}</p>
					) : (
						<p className={s.hint}>{models === null ? 'Checking Apple Intelligence…' : 'Apple Intelligence is ready. Runs on this Mac; nothing leaves it.'}</p>
					))}
			</section>

			<section className={s.section}>
				<h3>Command line</h3>
				<p className={s.hint}>
					Install a <code>t3lang</code> command so you can run <code>t3lang /path/to/folder</code> from the terminal.
				</p>
				<div className={s.cli}>
					<button className="mac-btn mac-btn-primary" onClick={doInstallCli} disabled={cliState === 'working'}>
						<Icon name="terminal" size={14} />
						{cliState === 'working' ? 'Installing…' : 'Install command line tool'}
					</button>
					{cliState === 'done' && (
						<p className={s.ok}>
							Installed at <code>{cliMessage}</code>. If <code>t3lang</code> isn't found, add that folder to your{' '}
							<code>PATH</code>.
						</p>
					)}
					{cliState === 'error' && <p className={s.err}>{cliMessage}</p>}
				</div>
			</section>

			<section className={s.section}>
				<h3>Recent projects</h3>
				<p className={s.hint}>{snap.recents.length} remembered.</p>
				<div>
					<button className="mac-btn" onClick={() => settings.clearRecents()} disabled={snap.recents.length === 0}>
						<Icon name="trash" size={13} /> Clear recent projects
					</button>
				</div>
			</section>

			<p className={s.version}>t3lang v3.5.0</p>
		</Modal>
	);
}
