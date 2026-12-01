/*!
 * SPDX-FileCopyrightText: 2024 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { createApp } from 'vue'
import Viewer from './views/Viewer.vue'
import { registerAudioCustomElement } from './models/audios.ts'
import { registerImageCustomElement } from './models/images.ts'
import { registerSheetmusicCustomElement } from './models/sheetmusic.ts'
import { registerVideoCustomElement } from './models/videos.ts'
import { logger } from './services/logger.ts'
import { isLegacyServer } from './utils/legacyServer.ts'
import { getViewer } from './viewer.ts'

/**
 * Mount the viewer and hand it to the shared service.
 *
 * This module is the heavy half of the library and is only ever reached
 * through a dynamic import, from the copy that wins the election, the
 * first time a file is opened. Importing the package does not pull it in.
 */
export async function mount(): Promise<void> {
	// The elements the built-in handlers name. Defining them here rather
	// than at registration is what keeps registering a handler cheap:
	// nothing can render one before the viewer itself exists anyway.
	await Promise.all([
		registerAudioCustomElement(),
		registerImageCustomElement(),
		registerSheetmusicCustomElement(),
		registerVideoCustomElement(),
	])

	const ViewerApp = createApp(Viewer)

	// Not `#viewer`: on Nextcloud 35 and older the viewer app is still on the
	// page, and styles the whole page while one exists (`body:has(#viewer)`
	// hides the header). Its own is the modal, gone once closed; this one stays
	const ViewerRoot = document.createElement('div')
	ViewerRoot.id = 'nc-viewer'
	document.body.appendChild(ViewerRoot)

	const ViewerInstance = ViewerApp.mount(ViewerRoot)
	getViewer()._setViewer(ViewerInstance as InstanceType<typeof Viewer>)
	logger.info('Viewer mounted', { ViewerInstance })

	if (isLegacyServer()) {
		logger.warn('@nextcloud/viewer is made for Nextcloud 36 and later. This server is older and has a viewer of its own, so Files may open either one, some handlers are missing, and the viewer has no settings. See "Nextcloud 35 and older" in the README of @nextcloud/viewer.')
	}
}
