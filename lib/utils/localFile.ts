/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import type { IFile } from '@nextcloud/files'
import type { ViewerSaveDetail } from '../viewer.ts'

/**
 * Whether the file only exists in the page, reached through an object URL:
 * a file staged for upload, a mail turned into a PDF. Nothing on the server
 * stands behind it, so the viewer cannot write it.
 *
 * @param file - The file to check
 */
export function isLocalFile(file: IFile): boolean {
	return file.source.startsWith('blob:')
}

/**
 * Hand an edited file made in the browser to whoever keeps it: the page that
 * opened it and any page listening to the viewer. Dispatches `save` on each
 * and waits for what they handed `waitUntil()`.
 *
 * @param targets - The opening and the viewer, where there are
 * @param file - The file that was edited
 * @param blob - The edited image
 * @throws {Error} When nobody took the bytes, or keeping them failed
 */
export async function saveLocalFile(targets: (EventTarget | null | undefined)[], file: IFile, blob: Blob): Promise<void> {
	const pending: Promise<unknown>[] = []
	for (const target of targets) {
		target?.dispatchEvent(new CustomEvent<ViewerSaveDetail>('save', {
			detail: {
				file,
				blob,
				waitUntil: (promise) => {
					pending.push(promise)
				},
			},
		}))
	}

	// Closing the editor on a save nobody took would lose the edit quietly
	if (pending.length === 0) {
		throw new Error('Nothing keeps the edits of a file made in the browser')
	}
	await Promise.all(pending)
}
