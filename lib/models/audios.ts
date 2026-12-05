/**
 * SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import AudioOutlineSvg from '@mdi/svg/svg/music-note-outline.svg?raw'
import { registerHandler } from '../handlers.ts'
import { logger } from '../services/logger.ts'
import { defineCustomElementOnce } from '../utils/customElements.ts'
import { t } from '../utils/l10n.ts'

/**
 * Mimes a file can carry, as the server assigns them or a remote storage
 * reports them, whose format a browser plays on its own.
 */
export const browserSupportedMimes = [
	'audio/aac',
	'audio/aacp',
	'audio/flac',
	'audio/mp4',
	'audio/mpeg',
	'audio/ogg',
	'audio/vorbis',
	// The same RIFF/WAVE container under all three of its names: the one in
	// common use, the registered one (RFC 2361) that mail clients send, and the
	// historic x- form. What plays is decided by the bytes, not by the name.
	'audio/vnd.wave',
	'audio/wav',
	'audio/webm',
	'audio/x-wav',
]

export const tagName = 'oca-viewer-audio'

/**
 * Register the audio custom element.
 */
export async function registerAudioCustomElement(): Promise<void> {
	// Vue comes with the component rather than with the package: this module
	// is loaded on every page, which should not be made to load Vue for it
	const [{ defineCustomElement }, { default: Audios }] = await Promise.all([
		import('vue'),
		import('../components/Audios.vue'),
	])
	const AudioElement = defineCustomElement(Audios, {
		shadowRoot: false,
	})

	defineCustomElementOnce(tagName, AudioElement)
}

/**
 * Register the audio handler.
 */
export function registerAudioHandler() {
	registerHandler({
		id: 'audios',
		// Defined when first needed: by the viewer as it mounts, or by a
		// <nc-viewer-file> showing one of these files outside of it
		onInit: registerAudioCustomElement,
		displayName: t('Audio player'),
		tagName,
		supportsEndToEndEncryption: true,

		iconSvgInline: AudioOutlineSvg,

		group: 'media',

		// Ready to play when the user steps to it, as the old viewer had it
		preload: async (node) => {
			const { preloadNeighbourAudio } = await import('../utils/neighbours.ts')
			await preloadNeighbourAudio(node)
		},

		enabled: (nodes) => {
			if (nodes.length === 0) {
				return false
			}

			return nodes.every((node) => {
				// Always allow browser supported mimes
				if (browserSupportedMimes.includes(node.mime)) {
					return true
				}

				return false
			})
		},
	})
	logger.info('Audio handler registered', { tagName })
}
