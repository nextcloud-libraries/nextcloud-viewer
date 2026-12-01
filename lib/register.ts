/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * `@nextcloud/viewer/register`: registering a handler, and nothing else.
 *
 * For an app that shows files in the viewer but never opens it itself, as
 * Text registers its editor for Markdown and plain text. Importing the main
 * entry also offers the importing copy as the page's viewer, and with it
 * the viewer itself, the built-in handlers and their dependencies, which
 * such an app then ships for nothing. This one does none of that: its
 * handlers go to whichever copy of the viewer the page mounts.
 */

export { canCompare, canView, getHandlers, registerHandler } from './handlers.ts'
export type { IHandler } from './handlers.ts'
export type { ViewerEmits, ViewerProps } from './viewer.ts'
