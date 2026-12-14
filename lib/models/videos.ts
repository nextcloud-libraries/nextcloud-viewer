/**
 * SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import MovieOutlineSvg from '@mdi/svg/svg/movie-outline.svg?raw'
import { registerHandler } from '../handlers.ts'
import { logger } from '../services/logger.ts'
import { defineCustomElementOnce } from '../utils/customElements.ts'
import { t } from '../utils/l10n.ts'

/**
 * Mimes a file can carry, as the server assigns them or a remote storage
 * reports them, whose format a browser plays on its own. Not what
 * `canPlayType` answers: a QuickTime file holding H.264 plays in Chromium,
 * which still says it cannot. MPEG-1/2 (`video/mpeg`) and Flash video
 * (`video/x-flv`) are left out, as neither Chromium nor Firefox reads them.
 */
export const browserSupportedMimes = [
	'video/ogg',
	'video/webm',
	'video/mp4',
	'video/x-m4v',
	'video/quicktime',
]

export const aliasedMimes = {
	'video/x-matroska': 'video/webm',
}

export const tagName = 'oca-viewer-video'

/**
 * Register the video custom element.
 */
export async function registerVideoCustomElement(): Promise<void> {
	// Vue comes with the component rather than with the package: this module
	// is loaded on every page, which should not be made to load Vue for it
	const [{ defineCustomElement }, { default: Videos }] = await Promise.all([
		import('vue'),
		import('../components/Videos.vue'),
	])
	const VideoElement = defineCustomElement(Videos, {
		shadowRoot: false,
	})

	defineCustomElementOnce(tagName, VideoElement)
}

/**
 * Register the video handler.
 */
export function registerVideoHandler() {
	registerHandler({
		id: 'videos',
		// Defined when first needed: by the viewer as it mounts, or by a
		// <nc-viewer-file> showing one of these files outside of it
		onInit: registerVideoCustomElement,
		displayName: t('Video player'),
		tagName,
		supportsEndToEndEncryption: true,

		iconSvgInline: MovieOutlineSvg,

		group: 'media',

		// Ready to play when the user steps to it, as the old viewer had it
		preload: async (node, space) => {
			const { preloadNeighbourVideo } = await import('../utils/neighbours.ts')
			await preloadNeighbourVideo(node, space)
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

				// Also allow aliased mimes
				const aliased = (aliasedMimes as Record<string, string | undefined>)[node.mime]
				if (aliased !== undefined && browserSupportedMimes.includes(aliased)) {
					return true
				}
				return false
			})
		},
	})
	logger.info('Video handler registered', { tagName })
}
