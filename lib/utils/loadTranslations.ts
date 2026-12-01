/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { setTranslations } from './l10n.ts'

let loading: Promise<void> | undefined

/**
 * Load the rest of the catalog and translate from it from then on.
 *
 * Called by the viewer as it mounts, before anything renders. Repeated
 * calls share the one fetch.
 */
export function loadTranslations(): Promise<void> {
	loading ??= import('./translations.ts').then(({ translations }) => setTranslations(translations))
	return loading
}
