/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { describe, expect, it, vi } from 'vitest'
import { scope } from '../lib/scope.ts'
import { makeHandler } from './factories.ts'

// For an app that only registers a handler, as Text does
describe('importing @nextcloud/viewer/register', () => {
	it('offers no viewer, and registers no handler of its own', async () => {
		vi.resetModules()
		const { getHandlers } = await import('../lib/register.ts')

		expect(scope.candidates).toHaveLength(0)
		expect(scope.service).toBeUndefined()
		expect(customElements.get('nc-viewer-file')).toBeUndefined()
		expect(getHandlers().size).toBe(0)
	})

	it('hands its handlers to the viewer another copy brings', async () => {
		vi.resetModules()
		const { registerHandler } = await import('../lib/register.ts')
		registerHandler(makeHandler({ id: 'text', tagName: 'text-viewer' }))

		vi.resetModules()
		const { getHandlers } = await import('../lib/index.ts')

		expect(getHandlers().get('text')?.tagName).toBe('text-viewer')
	})
})
