/*!
 * SPDX-FileCopyrightText: 2025 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { IFile, IFolder, IView } from '@nextcloud/files'
import type { ViewerEventMap, ViewerSession } from './session.ts'
import type ViewerVue from './views/Viewer.vue'

import { canView } from './handlers.ts'
import { getHandlerForFile } from './helpers/handlerHelper.ts'
import { loadImplementation, scope } from './scope.ts'
import { initHandlerElement } from './utils/customElements.ts'

/**
 * List of props provided to your custom component.
 * Use it like this:
 * ```ts
 * <script setup lang="ts">
 * import type { ViewerProps } from '@nextcloud/viewer'
 *
 * const props = defineProps<ViewerProps>()
 * ```
 */
export interface ViewerProps {
	/**
	 * The file to be displayed
	 */
	file: IFile

	/**
	 * The list of files currently opened in the viewer. When comparing, the
	 * two files compared, the older one first (see `comparison`)
	 */
	files: IFile[]

	/**
	 * Every file the viewer was opened with, those no handler shows
	 * included: what sits next to the file, such as its subtitles.
	 * Optional
	 */
	openedFiles?: IFile[]

	/**
	 * The max height of the viewer container
	 */
	maxHeight: number

	/**
	 * The max width of the viewer container
	 */
	maxWidth: number

	/**
	 * Whether the viewer is in editing mode
	 */
	editing: boolean

	/**
	 * Whether the sidebar is shown
	 */
	isSidebarShown: boolean

	/**
	 * Whether the file has loaded and is on screen, so it can take the
	 * keyboard: a handler that wants its own content focused, an editor's
	 * text say, focuses it then. Before, the element is still hidden. When
	 * comparing, only the newer file's is.
	 */
	shown?: boolean

	/**
	 * Quarter turns anticlockwise the viewer is showing on top of the
	 * file's own orientation, while a rotation is being written. Handlers
	 * that can turn their content should honour it; the rest may ignore it.
	 */
	turns?: number

	/**
	 * Optional client-side source to display instead of fetching from the server
	 * (e.g. an object URL for a freshly edited image not yet reflected in the
	 * server preview). Handlers that support it should prefer this over `file`.
	 */
	localSource?: string

	/**
	 * How the viewer compares `files`, or nothing when it is not comparing.
	 * Side by side, each of the two elements shows its own `file`; in
	 * differences, the only element shows what changed from the first file of
	 * `files`, the older one, to its `file` (see `IHandler.canShowDifferences`).
	 */
	comparison?: ComparisonView

	/**
	 * Whether the file is shown inline, outside the viewer, by a
	 * `<nc-viewer-file>` as the preview of a link to it. Start read-only and
	 * do not take over the page: no autoplay, no focus taken. A handler may
	 * offer its own way to switch to editing inline, as Text does; the full
	 * viewer, editing included, is one click away from the element's menu.
	 */
	embedded?: boolean
}

/**
 * How the viewer shows two files compared
 */
export type ComparisonView = 'side-by-side' | 'differences'

/**
 * How to compare two files
 */
export interface CompareOptions {
	/**
	 * The view to open on. Defaults to side by side, which is also what is
	 * shown when the handler cannot show the differences.
	 */
	view?: ComparisonView

	/**
	 * The handler to show both files with, rather than the one each would
	 * open with
	 */
	handlerId?: string
}

/**
 * List of emits that can be emitted by your custom component.
 * Use it like this:
 * ```ts
 * <script setup lang="ts">
 * import type { ViewerEmits } from '@nextcloud/viewer'
 *
 * const emit = defineEmits<ViewerEmits>()
 * ```
 */
export interface ViewerEmits {
	/**
	 * Emit this event to notify the viewer that your component is done loading.
	 */
	loaded: []

	/**
	 * Emit this event to notify the viewer that an  error occurred while loading the file.
	 * If provided, a custom error message will be shown.
	 *
	 * @param error The error that occurred
	 */
	errored: [Error]

	/**
	 * Emit this event to disable or enable the swiping gesture.
	 * This is usually used when your component provides its own swiping mechanism (e.g. the video player controls).
	 */
	'update:canSwipe': [boolean]

	/**
	 * Emit this event to notify the viewer that the editing mode changed.
	 *
	 * @param editing Whether the viewer is now in editing mode
	 */
	'update:editing': [boolean]

	/**
	 * Emit this event when your component starts or stops playing media. The
	 * slideshow waits while media plays, rather than moving on in the middle of it.
	 *
	 * @param playing Whether media is playing
	 */
	'update:playing': [boolean]

	/**
	 * Emit this event once you wrote the file you show, with the node as
	 * written (its new etag, its new mtime), before announcing it with
	 * `files:node:updated`. The viewer then keeps your element for that
	 * update, rather than mounting a new one to show the new version.
	 *
	 * @param file The file shown, as written
	 */
	'update:file': [IFile]
}

/**
 * What the viewer hands the element of the handler showing a file, with the
 * `before-download` event it dispatches on it before downloading that file,
 * from its own Download, Ctrl+S or the Files download action. A handler with
 * edits not written yet saves them first:
 * ```ts
 * element.addEventListener('before-download', (event) => {
 *   if (dirty) {
 *     event.detail.waitUntil(save())
 *   }
 * })
 * ```
 * A promise that rejects cancels the download, and the viewer says so.
 */
export interface ViewerBeforeDownloadDetail {
	/**
	 * The file about to be downloaded
	 */
	file: IFile

	/**
	 * Hold the download until the promise settles
	 *
	 * @param promise - What the download waits for
	 */
	waitUntil(promise: Promise<unknown>): void
}

/**
 * What the viewer hands the page that opened a file made in the browser, one
 * with a `blob:` source, with the `save` event it dispatches once that file
 * was edited. The viewer has nowhere to write such a file, so the page keeps
 * the edited bytes itself:
 * ```ts
 * session.addEventListener('save', (event) => {
 *   event.detail.waitUntil(keep(event.detail.file, event.detail.blob))
 * })
 * ```
 * The editor stays open until the promise settles. A promise that rejects,
 * or no promise at all, fails the save, and the edit stays in the editor.
 */
export interface ViewerSaveDetail extends ViewerBeforeDownloadDetail {
	/**
	 * The edited image, in the format of the file
	 */
	blob: Blob
}

/**
 * Options for opening the viewer
 */
export type ViewerOptions = {
	/**
	 * Will be called to append more files when reaching the end of the current list
	 */
	loadMore?: () => Promise<IFile[]>

	/**
	 * Whether to open straight into editing mode (e.g. from an `editing=true` URL).
	 * Ignored for handlers that do not support editing.
	 */
	editing?: boolean

	/**
	 * Whether the viewer can loop from last to first item and vice versa. Defaults to true.
	 */
	canLoop?: boolean

	/**
	 * Whether to start the slideshow as soon as the viewer opens. Ignored for
	 * a single file, as there is nothing to move on to.
	 */
	startSlideshow?: boolean

	/**
	 * Whether to offer the Files sidebar for the open file. Defaults to true.
	 * Turn it off for a file the sidebar cannot resolve, such as an old
	 * version of a file, which is served from its own dav endpoint.
	 */
	enableSidebar?: boolean

	/**
	 * The files view the viewer was opened from. Forwarded to the file actions
	 * rendered inside the viewer (download, delete, details, …) so they can run
	 * with the same context as in the files list.
	 */
	view?: IView

	/**
	 * The folder the opened files live in. Forwarded to those file actions.
	 */
	folder?: IFolder
}

const defaultViewerOptions: ViewerOptions = {
	canLoop: true,
	enableSidebar: true,
}

export interface ViewerAPI {
	/**
	 * Show files. Resolves with the session of this opening, which tells of
	 * the file shown, editing and the viewer closing (see `ViewerEventMap`).
	 */
	open(nodes: IFile[], file?: IFile, options?: ViewerOptions, handlerId?: string): Promise<ViewerSession>
	openFolder(folder: IFolder, file?: IFile, options?: ViewerOptions, handlerId?: string): Promise<ViewerSession>
	/**
	 * Show `file` compared with `base`, an older version of it: what changed
	 * from `base` to `file`. Side by side, `base` is on the left. Resolves with
	 * the session of this opening.
	 */
	compare(file: IFile, base: IFile, options?: CompareOptions): Promise<ViewerSession>

	/**
	 * Show an already-opened file by its id, without an `update:file` event.
	 * Used to sync the viewer to browser history (back/forward).
	 *
	 * @param fileid - The id of the file to show
	 */
	goTo(fileid: number): void

	/**
	 * Close the viewer.
	 */
	close(): void

	/**
	 * Set the editing state (used to sync with the `editing` URL param).
	 *
	 * @param editing - Whether the viewer should be in editing mode
	 */
	setEditing(editing: boolean): void
}

/**
 * The viewer of the page. Tells any page of the file shown, editing and the
 * viewer closing, whoever opened it (see `ViewerEventMap`).
 */
export class Viewer extends EventTarget implements ViewerAPI {
	private viewer: InstanceType<typeof ViewerVue> | null = null

	/**
	 * Set the viewer instance (called from init.ts)
	 * Private, do not use directly.
	 *
	 * @param viewer - The mounted Viewer Vue component instance
	 */
	_setViewer(viewer: InstanceType<typeof ViewerVue>) {
		this.viewer = viewer
	}

	/**
	 * The mounted viewer, loading the implementation the first time one
	 * is needed. Nothing on the page carries the viewer's own weight
	 * until a file is actually opened.
	 */
	private async mounted(): Promise<InstanceType<typeof ViewerVue>> {
		if (!this.viewer) {
			await loadImplementation()
		}
		if (!this.viewer) {
			throw new Error('The viewer implementation did not register itself')
		}
		return this.viewer
	}

	async open(nodes: IFile[], file?: IFile, options: ViewerOptions = defaultViewerOptions, handlerId?: string): Promise<ViewerSession> {
		return (await this.mounted()).open(nodes, file, options, handlerId)
	}

	async openFolder(folder: IFolder, file?: IFile, options: ViewerOptions = defaultViewerOptions, handlerId?: string): Promise<ViewerSession> {
		return (await this.mounted()).openFolder(folder, file, options, handlerId)
	}

	async compare(file: IFile, base: IFile, options?: CompareOptions): Promise<ViewerSession> {
		return (await this.mounted()).compare(file, base, options)
	}

	goTo(fileid: number): void {
		this.viewer?.goTo(fileid)
	}

	close(): void {
		this.viewer?.close()
	}

	setEditing(editing: boolean): void {
		this.viewer?.setEditing(editing)
	}

	addEventListener<K extends keyof ViewerEventMap>(type: K, listener: (event: ViewerEventMap[K]) => void, options?: boolean | AddEventListenerOptions): void
	addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void
	addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void {
		super.addEventListener(type, listener, options)
	}

	removeEventListener<K extends keyof ViewerEventMap>(type: K, listener: (event: ViewerEventMap[K]) => void, options?: boolean | EventListenerOptions): void
	removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void
	removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void {
		super.removeEventListener(type, listener, options)
	}

	/**
	 * The element that shows a file, to render it outside the viewer, as the
	 * preview of a file link in a chat or a document does.
	 *
	 * Resolves with the tag name of the custom element of the handler the
	 * viewer would open the file with, once that element is defined (see
	 * `IHandler.onInit`), or with nothing when no handler takes the file. The
	 * element takes the props every handler does (`ViewerProps`), and says it
	 * has loaded or failed with the same events. Loads nothing of the viewer
	 * itself.
	 *
	 * @param file - The file to show
	 */
	async elementFor(file: IFile): Promise<string | undefined> {
		// The one the viewer opens it with, for a file it can show at all
		const handler = canView(file) ? getHandlerForFile(file) : undefined
		if (handler === undefined) {
			return undefined
		}
		await initHandlerElement(handler)
		return handler.tagName
	}
}

/**
 * Get the shared viewer instance, creating it on first use.
 *
 * Shared across every copy of the library on the page that speaks the
 * same handler ABI, so the viewer stays the single modal it has to be.
 */
export function getViewer(): Viewer {
	return scope.service ??= new Viewer()
}
