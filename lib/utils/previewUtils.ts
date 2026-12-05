/**
 * SPDX-FileCopyrightText: 2023 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { IFile } from '@nextcloud/files'

import { getCurrentUser } from '@nextcloud/auth'
import { getCapabilities } from '@nextcloud/capabilities'
import { encodePath } from '@nextcloud/paths'
import { generateUrl } from '@nextcloud/router'
import { getSharingToken, isPublicShare } from '@nextcloud/sharing/public'
import { useViewerSettings } from '../composables/useViewerSettings.ts'
import { browserSupportedMimes } from '../models/images.ts'
import { canDownload } from './canDownload.ts'
import { publicShareOf } from './publicShare.ts'

interface PreviewCapabilities {
	core?: {
		previews?: {
			max_width?: number
			max_height?: number
		}
	}
}

/** The space a preview has to fill, in CSS pixels */
interface AvailableSpace {
	width: number
	height: number
}

/**
 * Preview sizes are rounded up to a multiple of this many pixels.
 *
 * The server renders, and caches, one preview per size asked for. Asking
 * for the exact space available would mean a fresh render for every window
 * the file is looked at in, so a handful of sizes are shared instead.
 */
const SIZE_STEP = 256

/**
 * The size asked for when the user zooms in for detail.
 *
 * The server renders no preview larger than the original, nor than its own
 * `preview_max_x`/`preview_max_y` (4096 by default), so this gets the most
 * detail it will give. The ceiling is for a server allowed more, as a
 * bitmap past this many pixels is more than a browser handles comfortably.
 */
const LARGEST_PREVIEW = 8192

/**
 * Where the server caps its previews when its capabilities do not say:
 * `preview_max_x`/`preview_max_y` default to 4096
 */
const DEFAULT_PREVIEW_MAX = 4096

/**
 * The largest file read in place of its preview to zoom into. Past this,
 * the strip it replaces is the better deal than waiting on the download
 */
const MAX_ORIGINAL_BYTES = 50 * 1024 * 1024

/**
 * The pixel size to ask a preview for.
 *
 * As many pixels as the space it has to fill, and never more than the
 * display can show: asking for the full screen for a picture shown in a
 * corner of it has the server render an image nobody will see the detail
 * of, which on a HiDPI display is several times the work.
 *
 * @param available - The space the preview has to fill, in CSS pixels
 */
function previewSize(available?: AvailableSpace): { x: number, y: number } {
	const ratio = window.devicePixelRatio || 1
	const display = {
		x: Math.floor(screen.width * ratio),
		y: Math.floor(screen.height * ratio),
	}

	if (!available?.width || !available.height) {
		return display
	}

	const step = (value: number) => Math.ceil((value * ratio) / SIZE_STEP) * SIZE_STEP
	return {
		x: Math.min(display.x, step(available.width)),
		y: Math.min(display.y, step(available.height)),
	}
}

/**
 * @param file - The file to resolve a preview URL for
 * @param available - The space the preview has to fill, in CSS pixels.
 *   Defaults to the whole display, for a caller that does not know yet.
 * @return the preview url if the file have an existing preview or the absolute dav remote path if none.
 */
export function getPreviewIfAny(file: IFile, available?: AvailableSpace): string {
	const { x, y } = previewSize(available)
	if (file.attributes.previewUrl) {
		return sizedPreviewUrl(file.attributes.previewUrl, x, y)
	}

	// Encoded: this is handed to a media element as its `src`, and a name
	// holding a `#` or a `?` would otherwise cut the URL short.
	if (showsOriginal(file, x, y)) {
		return file.encodedSource
	}
	return serverPreview(file, x, y) ?? file.encodedSource
}

/**
 * Whether to show the file itself rather than its preview, when the browser
 * can show it and the share lets it be downloaded.
 *
 * Either the user chose originals in the viewer settings, or the server
 * would render the file smaller than the space it fills: an admin can cap
 * previews well below the screen (`preview_max_x`, `preview_max_y`), and the
 * server then answers that small preview however large it is asked for, so
 * the picture shows blurred. Its capabilities say where the cap is, without
 * fetching a preview to find out. Older servers do not say.
 *
 * @param file - The file to show
 * @param x - The pixels wide it fills
 * @param y - The pixels high it fills
 */
function showsOriginal(file: IFile, x: number, y: number): boolean {
	if (!browserSupportedMimes.includes(file.mime ?? '')
		// A share that forbids downloading serves the preview, never the file
		|| !canDownload(file)) {
		return false
	}
	if (useViewerSettings().originalImages.value) {
		return true
	}
	const limit = (getCapabilities() as PreviewCapabilities).core?.previews
	if (!limit?.max_width || !limit.max_height) {
		return false
	}
	return x > limit.max_width || y > limit.max_height
}

/**
 * The preview an app chose for a file, at the size it is shown in.
 *
 * Its size is set as the Files app sets it for its list: the app hands a
 * preview URL, sized for its own list, and the size asked for replaces
 * its own. The trash bin's is 32 pixels wide, which the viewer showed a
 * picture from at full screen. Its proportions are kept (`a=1`) rather
 * than cropped square.
 *
 * @param previewUrl - The preview the app chose
 * @param x - The most pixels wide
 * @param y - The most pixels high
 */
function sizedPreviewUrl(previewUrl: string, x: number, y: number): string {
	// No size to ask for, as before the page has one: the app's own then
	if (x <= 0 || y <= 0) {
		return previewUrl
	}
	const url = new URL(previewUrl, window.location.origin)
	url.searchParams.set('x', String(x))
	url.searchParams.set('y', String(y))
	url.searchParams.set('a', '1')
	// Kept as the app gave it, relative or not
	return url.origin === window.location.origin && !/^https?:/.test(previewUrl)
		? url.pathname + url.search
		: url.href
}

/**
 * The server's preview of a file, at the size it would be shown in.
 *
 * Nothing for a file without one, nor for a preview an app chose
 * (`previewUrl`): only the server's keeps the file's own proportions
 * (`a=true`), which is what a video is sized from before it has loaded.
 *
 * @param file - The file to resolve a preview URL for
 * @param available - The space it will be shown in
 */
export function getServerPreview(file: IFile, available?: AvailableSpace): string | undefined {
	if (file.attributes.previewUrl) {
		return undefined
	}
	const { x, y } = previewSize(available)
	return serverPreview(file, x, y)
}

/**
 * The most detailed preview the server will render of a file, to zoom into.
 *
 * Nothing for a file without a server preview, or with one an app chose
 * (`previewUrl`), which its app sized for its own list.
 *
 * @param file - The file to resolve a preview URL for
 */
export function getLargestPreview(file: IFile): string | undefined {
	if (file.attributes.previewUrl) {
		return undefined
	}
	return serverPreview(file, LARGEST_PREVIEW, LARGEST_PREVIEW)
}

/**
 * The URL of a server preview of a file, at most this many pixels on each side.
 *
 * @param file - The file to resolve a preview URL for
 * @param x - The most pixels wide
 * @param y - The most pixels high
 */
function serverPreview(file: IFile, x: number, y: number): string | undefined {
	const searchParams = `fileId=${file.fileid}`
		+ `&x=${x}`
		+ `&y=${y}`
		+ '&a=true'
		// A dav etag is quoted, and it reaches us either way round depending on
		// who wrote it, so both forms go: what is left has to be the same
		// string whichever it came from, or the URL is a different one for
		// the same file and the preview is fetched again for nothing.
		+ (file.attributes.etag ? `&etag=${String(file.attributes.etag).replace(/&quot;|"/g, '')}` : '')

	if (!file.attributes.hasPreview) {
		return undefined
	}

	// The path inside the share: a folder share finds the file by it, and
	// its name alone only matches one at the top of it. A file share
	// answers for the file shared, whatever the path
	const share = publicShareOf(file)
	if (share !== undefined) {
		return generateUrl(`/apps/files_sharing/publicpreview/${share.token}?file=${encodePath(share.path)}&${searchParams}`)
	}
	if (isPublicShare()) {
		return generateUrl(`/apps/files_sharing/publicpreview/${getSharingToken()}?file=${encodePath(file.path)}&${searchParams}`)
	}
	// Only answered for someone logged in. A guest is shown the file itself,
	// which the page that showed it to them lets them read
	if (getCurrentUser() === null) {
		return undefined
	}
	return generateUrl(`/core/preview?${searchParams}`)
}

/**
 * The file itself, to zoom into when its most detailed preview is a strip.
 *
 * The server caps the long side of a preview (4096 pixels by default), so a
 * very tall or very wide picture comes as a strip narrower than the screen:
 * nothing in it is readable, however far it is zoomed. A picture the preview
 * already shows wider than the screen is left to its preview, which is
 * enough to zoom into and a fraction of the download.
 *
 * Only for a file the browser shows, the share lets download, and that is
 * not too large to fetch.
 *
 * @param file - The file shown
 * @param preview - Its most detailed preview
 * @param preview.width - How many pixels wide it is
 * @param preview.height - How many pixels high it is
 */
export function originalForZoom(file: IFile, preview: { width: number, height: number }): string | undefined {
	if (!browserSupportedMimes.includes(file.mime ?? '')
		|| !canDownload(file)
		|| (file.size ?? 0) > MAX_ORIGINAL_BYTES) {
		return undefined
	}
	const limit = (getCapabilities() as PreviewCapabilities).core?.previews
	const cappedWidth = preview.width >= (limit?.max_width || DEFAULT_PREVIEW_MAX)
	const cappedHeight = preview.height >= (limit?.max_height || DEFAULT_PREVIEW_MAX)
	const display = previewSize()
	if ((cappedHeight && preview.width < display.x) || (cappedWidth && preview.height < display.y)) {
		return file.encodedSource
	}
	return undefined
}
