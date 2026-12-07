import type { MenuItem, PredefinedMenuItem, Submenu } from '@tauri-apps/api/menu';
import type { Catalog } from './project';
import { app } from './state';
import { confirmDialog, revealInDir } from './tauri';
import { statesFor } from './xliff/types';

/** Native menus need the Tauri runtime; in a plain browser we fall back to nothing. */
const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

type Item = { text: string; enabled?: boolean; action?: () => void; items?: Item[] } | 'separator';

async function popup(items: Item[]) {
	const m = await import('@tauri-apps/api/menu');
	const build = (list: Item[]): Promise<Array<MenuItem | Submenu | PredefinedMenuItem>> =>
		Promise.all(
			list.map(async (it) =>
				it === 'separator'
					? m.PredefinedMenuItem.new({ item: 'Separator' })
					: it.items
						? m.Submenu.new({ text: it.text, enabled: it.enabled ?? true, items: await build(it.items) })
						: m.MenuItem.new({ text: it.text, enabled: it.enabled ?? true, action: it.action })
			)
		);
	const menu = await m.Menu.new({ items: await build(items) });
	await menu.popup();
}

/** "Set all to state" submenu: every entry of the catalog, in the given languages. */
function stateSubmenu(cat: Catalog, langs: string[], text: string): Item {
	const set = (state: string | undefined) => {
		app.activeId = cat.id;
		app.updateTargets(
			cat.units.map((u) => u.key),
			langs,
			(t) => (t.state = state)
		);
	};
	return {
		text,
		enabled: langs.length > 0 && cat.units.length > 0,
		items: [{ text: 'No state', action: () => set(undefined) }, 'separator', ...statesFor(cat.version).map((st) => ({ text: st, action: () => set(st) }))]
	};
}

/** Right-click menu for a catalog (sidebar item or editor title). */
export async function showCatalogMenu(cat: Catalog, hooks: { onAddLanguage: () => void }) {
	if (!inTauri) return;
	const fileCount = [cat.source, ...cat.languages].filter((f) => f.exists).length;
	await popup([
		{
			text: 'Add language…',
			action: () => {
				app.activeId = cat.id;
				hooks.onAddLanguage();
			}
		},
		{ text: 'Sort entries by key', action: () => app.sortUnits(cat.id) },
		stateSubmenu(cat, cat.languages.map((l) => l.lang), 'Set all entries to state (all languages)'),
		{
			text: 'Reveal in Finder',
			enabled: cat.source.exists,
			action: () => void revealInDir(cat.source.path)
		},
		'separator',
		{
			text: `Move “${cat.base}.${cat.ext}” to Trash…`,
			action: async () => {
				const ok = await confirmDialog(
					fileCount
						? `Move “${cat.base}.${cat.ext}” and its translations to the trash?\n\n${fileCount} file(s) will be moved.`
						: `Remove “${cat.base}.${cat.ext}”? No files exist on disk yet.`,
					'Delete catalog'
				);
				if (ok) await app.deleteCatalog(cat.id);
			}
		}
	]);
}

/** Right-click menu for a single translation file (language pill). */
export async function showLanguageMenu(cat: Catalog, lang: string) {
	if (!inTauri) return;
	const lf = cat.languages.find((l) => l.lang === lang);
	if (!lf) return;
	const name = lf.path.split('/').pop() ?? lf.path;
	await popup([
		stateSubmenu(cat, [lang], `Set all ${lang} entries to state`),
		{ text: 'Reveal in Finder', enabled: lf.exists, action: () => void revealInDir(lf.path) },
		'separator',
		{
			text: `Move “${name}” to Trash…`,
			action: async () => {
				const ok = await confirmDialog(
					lf.exists
						? `Move “${name}” to the trash?\n\nAll ${lang} translations are removed from this catalog.`
						: `Remove language “${lang}”? Its file has not been saved yet.`,
					'Delete language file'
				);
				if (ok) await app.deleteLanguage(cat.id, lang);
			}
		}
	]);
}

/** Right-click menu for the catalog list background. */
export async function showListMenu(hooks: { onNewCatalog: () => void }) {
	if (!inTauri) return;
	await popup([
		{ text: 'New catalog…', action: hooks.onNewCatalog },
		{
			text: 'Reveal project in Finder',
			enabled: !!app.projectRoot,
			action: () => void revealInDir(app.projectRoot!)
		}
	]);
}
