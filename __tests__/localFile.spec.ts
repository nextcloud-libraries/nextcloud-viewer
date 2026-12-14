/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import type { ViewerSaveDetail } from '../lib/viewer.ts'

import { describe, expect, it, vi } from 'vitest'
import { isLocalFile, saveLocalFile } from '../lib/utils/localFile.ts'
import { makeBlobFile, makeFile } from './factories.ts'

describe('isLocalFile', () => {
	it('tells a file made in the browser from one on the server', () => {
		expect(isLocalFile(makeBlobFile('photo.jpg', 'image/jpeg'))).toBe(true)
		expect(isLocalFile(makeFile())).toBe(false)
	})
})

describe('saveLocalFile', () => {
	const file = makeBlobFile('photo.jpg', 'image/jpeg')
	const blob = new Blob(['x'], { type: 'image/jpeg' })

	it('hands the edited bytes to every target and waits for them', async () => {
		let kept = false
		const opener = new EventTarget()
		const viewer = new EventTarget()
		const seen = vi.fn()
		opener.addEventListener('save', (event) => {
			const { detail } = event as CustomEvent<ViewerSaveDetail>
			seen(detail.file, detail.blob)
			detail.waitUntil(Promise.resolve().then(() => {
				kept = true
			}))
		})
		viewer.addEventListener('save', seen)

		await saveLocalFile([opener, undefined, viewer], file, blob)

		expect(seen).toHaveBeenCalledWith(file, blob)
		expect(seen).toHaveBeenCalledTimes(2)
		expect(kept).toBe(true)
	})

	// The editor closes on a save that went through: one nobody took would
	// lose the edit without a word
	it('fails when nobody keeps the bytes', async () => {
		const opener = new EventTarget()
		opener.addEventListener('save', vi.fn())

		await expect(saveLocalFile([opener], file, blob)).rejects.toThrow()
	})

	it('fails when keeping the bytes fails', async () => {
		const opener = new EventTarget()
		opener.addEventListener('save', (event) => {
			(event as CustomEvent<ViewerSaveDetail>).detail.waitUntil(Promise.reject(new Error('full')))
		})

		await expect(saveLocalFile([opener], file, blob)).rejects.toThrow('full')
	})
})
