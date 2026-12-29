/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import type { GettextTranslationBundle } from '@nextcloud/l10n/gettext'

import { getGettextBuilder } from '@nextcloud/l10n/gettext'

/** One locale's parsed po file, as gettext-parser returns it */
export interface Catalog {
	locale: string
	json: GettextTranslationBundle
}

interface Gettext {
	/**
	 * Get translated string (singular form), optionally with placeholders
	 *
	 * @param original original string to translate
	 * @param placeholders map of placeholder key to value
	 */
	gettext(original: string, placeholders?: Record<string, string | number>): string

	/**
	 * Get translated string with plural forms
	 *
	 * @param singular Singular text form
	 * @param plural Plural text form to be used if `count` requires it
	 * @param count The number to insert into the text
	 * @param placeholders optional map of placeholder key to value
	 */
	ngettext(singular: string, plural: string, count: number, placeholders?: Record<string, string | number>): string
}

/**
 * Build a gettext instance for the user's locale out of the given catalogs.
 *
 * @param catalogs - The parsed po files to translate from
 */
function build(catalogs: Catalog[]): Gettext {
	const builder = getGettextBuilder().detectLanguage()
	catalogs.forEach(({ locale, json }) => builder.addTranslation(locale, json))
	return builder.build() as Gettext
}

// Importing the package only ever shows the handful of strings its file
// actions are named after, so that is all it carries. Anything else
// translates to itself until the full catalog is in.
let gt = build(__TRANSLATIONS_EAGER__)

/**
 * Translate from these catalogs from then on.
 *
 * Kept apart from fetching them (`loadTranslations.ts`): a page that only
 * registers a handler never loads the full catalog, and should not ship it.
 *
 * @param catalogs - The parsed po files to translate from
 */
export function setTranslations(catalogs: Catalog[]): void {
	gt = build(catalogs)
}

// Bound through the current instance rather than to it, so that strings
// looked up after the full catalog lands come out translated.
export const t: Gettext['gettext'] = (original, placeholders) => gt.gettext(original, placeholders)
export const n: Gettext['ngettext'] = (singular, plural, count, placeholders) => gt.ngettext(singular, plural, count, placeholders)
