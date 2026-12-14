<!--
  - SPDX-FileCopyrightText: 2025 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<!-- Only render while a file is shown: the modal is teleported to the body
	     and keeps exposing a `dialog` role to assistive technology otherwise. -->
	<NcModal
		v-if="!!currentFile || !!errorString"
		ref="modal"
		v-model:slideshowRunning="slideshowRunning"
		:additionalTrapElements="trapElements"
		:clearViewDelay="-1 /* disable fade-out because of accessibility reasons */"
		:closeButtonOutside="true"
		:dark="true"
		:data-handler="currentHandler?.id"
		:disableSwipe="!canSwipe || editing"
		:enableSlideshow="!isComparing && currentHandler?.canSlideshow !== false && (hasPrevious || hasNext)"
		:hasNext="!isComparing && hasNext"
		:hasPrevious="!isComparing && hasPrevious"
		:inlineActions="inlineActions"
		:lightBackdrop="lightBackdrop"
		:name="modalName"
		:show="!!currentFile || !!errorString"
		:noClose="settingsOpen /* Escape belongs to the settings over it */"
		:slideshowDelay="slideshowDelay * 1000"
		:slideshowPaused="slideshowPaused"
		:spreadNavigation="true"
		:style="{ width: isSidebarShown ? `${sidebarPosition}px` : null }"
		:class="{ 'viewer__modal--default': followsTheme }"
		class="viewer__modal"
		size="full"
		@close="close"
		@previous="previous"
		@next="next">
		<!-- Header actions -->
		<template #actions>
			<!-- Ahead of the edit button, which is where it appears -->
			<NcActionButton
				v-if="offerRotate"
				:closeAfterClick="false"
				@click="rotateLeft">
				<template #icon>
					<RotateLeftIcon :size="20" />
				</template>
				{{ t('Rotate left') }}
			</NcActionButton>

			<!-- Internal edit action, handled by the handler itself -->
			<NcActionButton
				v-if="offerEdit"
				closeAfterClick
				@click="editing = true">
				<template #icon>
					<PencilIcon :size="20" />
				</template>
				{{ t('Edit') }}
			</NcActionButton>

			<!-- Between the two ways of comparing, when the handler has both -->
			<NcActionButton
				v-if="offerDifferences"
				closeAfterClick
				@click="toggleDifferences">
				<template #icon>
					<CompareHorizontalIcon v-if="showsDifferences" :size="20" />
					<FileCompareIcon v-else :size="20" />
				</template>
				{{ showsDifferences ? t('Show side by side') : t('Show differences') }}
			</NcActionButton>

			<!-- Full screen, which is the point of a viewer on a large photo -->
			<NcActionButton
				closeAfterClick
				@click="toggleFullScreen">
				<template #icon>
					<FullscreenExitIcon v-if="isFullscreen" :size="20" />
					<FullscreenIcon v-else :size="20" />
				</template>
				{{ isFullscreen ? t('Exit full screen') : t('Full screen') }}
			</NcActionButton>

			<!-- Open sidebar for the current file -->
			<NcActionButton
				v-if="offerSidebar"
				closeAfterClick
				@click="showSidebar">
				<template #icon>
					<DockRight :size="20" />
				</template>
				{{ t('Open sidebar') }}
			</NcActionButton>

			<!-- The viewer's own, for an opener that gives the Files actions
			     nothing to run in -->
			<template v-if="!hasFilesContext">
				<NcActionButton
					v-if="canDownloadFile"
					closeAfterClick
					@click="downloadFile(currentFile!)">
					<template #icon>
						<DownloadIcon :size="20" />
					</template>
					{{ t('Download') }}
				</NcActionButton>
				<NcActionButton
					v-if="canDeleteFile"
					closeAfterClick
					@click="deleteFile(currentFile!)">
					<template #icon>
						<TrashCanOutlineIcon :size="20" />
					</template>
					{{ t('Delete') }}
				</NcActionButton>
			</template>

			<!-- Files actions available for the current file (download, delete, …).
			     Top-level actions, unless a submenu (e.g. "Set reminder") is open. -->
			<template v-if="!openedSubmenu">
				<NcActionButton
					v-for="action in fileActions"
					:key="action.id"
					:isMenu="isValidMenu(action)"
					:closeAfterClick="!isValidMenu(action)"
					@click="onActionClick(action)">
					<template #icon>
						<NcIconSvgWrapper :svg="actionIcon(action)" :size="20" />
					</template>
					{{ actionLabel(action) }}
				</NcActionButton>
			</template>

			<!-- Open submenu: a back entry followed by the parent's children -->
			<template v-else>
				<NcActionButton @click="onBackToMenuClick">
					<template #icon>
						<ChevronLeft :size="20" />
					</template>
					{{ actionLabel(openedSubmenu) }}
				</NcActionButton>
				<NcActionButton
					v-for="action in enabledSubmenuActions[openedSubmenu.id]"
					:key="action.id"
					closeAfterClick
					@click="handleAction(action)">
					<template #icon>
						<NcIconSvgWrapper :svg="actionIcon(action)" :size="20" />
					</template>
					{{ actionLabel(action) }}
				</NcActionButton>
			</template>
		</template>

		<!-- Loading overlay, shown on top of the (mounted but hidden) handler.
		     It fades out over the file once that is shown -->
		<Transition name="viewer__loading">
			<span
				v-if="loading && !errorString"
				class="viewer__loading"
				:class="{ 'viewer__loading--placeholder': placeholder }">
				<!-- The picture's colours, blurred, at the size it will take -->
				<span
					v-if="placeholder"
					class="viewer__placeholder"
					:style="{ width: `${placeholder.width}px`, height: `${placeholder.height}px` }">
					<NcBlurHash :hash="placeholder.hash" />
				</span>
				<NcLoadingIcon :appearance="lightBackdrop ? 'dark' : 'light'" :size="32" />
				<span class="viewer__loading-hint" role="status">
					<template v-if="slowLoading">{{ t('Still loading…') }}</template>
				</span>
			</span>
		</Transition>

		<!-- Error message -->
		<NcEmptyContent
			v-if="errorString"
			class="viewer__error"
			:name="errorString"
			:description="t('We were unable to display the requested file.')">
			<template #icon>
				<FileAlertOutlineIcon />
			</template>
			<template v-if="currentFile" #action>
				<NcButton @click="retry">
					{{ t('Try again') }}
				</NcButton>
			</template>
		</NcEmptyContent>

		<!--
			The handler is always mounted while a file is set (only hidden with
			v-show while loading or on error) so that it can actually load and
			emit its `loaded` event. It must not share the v-if chain with the
			loading spinner, otherwise it would never mount and never load.
		-->
		<!-- Comparison of two files: side by side, or the differences in one -->
		<div
			v-if="isComparing"
			v-show="!loading && !errorString"
			class="viewer__comparison"
			:style="{ gap: `${COMPARISON_GAP}px` }">
			<!-- The handlers are custom elements: they observe hyphenated
			     attributes, so camelCase bindings are lost whenever the element
			     is patched before it upgrades. -->
			<!-- eslint-disable vue/attribute-hyphenation -->
			<component
				:is="currentHandler?.tagName"
				v-if="showsDifferences && currentFile && elementReady(currentHandler)"
				:key="`differences-${comparisonKey}`"
				:file="currentFile"
				:files="comparedFiles"
				comparison="differences"
				:shown="fileShown"
				:is-sidebar-shown="isSidebarShown"
				:max-height="height"
				:max-width="width"
				:editing="false"
				@loaded="onLoad"
				@errored="onError" />
			<!-- The older one on the left, as diffs read -->
			<template v-else-if="!showsDifferences">
				<component
					:is="comparisonHandler?.tagName"
					v-if="comparisonFile && elementReady(comparisonHandler)"
					:key="`before-${comparisonKey}`"
					:file="comparisonFile"
					:files="comparedFiles"
					comparison="side-by-side"
					:is-sidebar-shown="isSidebarShown"
					:max-height="height"
					:max-width="(width - COMPARISON_GAP) / 2"
					:editing="false"
					@loaded="onLoad"
					@errored="onError" />
				<component
					:is="currentHandler?.tagName"
					v-if="currentFile && elementReady(currentHandler)"
					:key="`after-${comparisonKey}`"
					:file="currentFile"
					:files="comparedFiles"
					comparison="side-by-side"
					:shown="fileShown"
					:is-sidebar-shown="isSidebarShown"
					:max-height="height"
					:max-width="(width - COMPARISON_GAP) / 2"
					:editing="false"
					@loaded="onLoad"
					@errored="onError" />
			</template>
		</div>

		<!-- Single file view -->
		<component
			:is="currentHandler?.tagName"
			v-else-if="currentFile && elementReady(currentHandler)"
			v-show="!loading && !errorString"
			:key="`${mountedSource}-${reloadKey}`"
			ref="handlerElement"
			:can-swipe="canSwipe"
			:file="currentFile"
			:files="currentFileList"
			:opened-files="openedFiles"
			:is-sidebar-shown="isSidebarShown"
			:shown="fileShown"
			:max-height="height"
			:max-width="width"
			:editing="editing"
			:turns="turns"
			:local-source="editedSources[currentFile.source]"
			@loaded="onLoad"
			@errored="onError" />
		<!-- eslint-enable vue/attribute-hyphenation -->

		<!-- A turn written to the file, said briefly in the corner -->
		<Transition name="viewer__rotated">
			<span v-if="rotationSaved" class="viewer__rotated" role="status">
				<CheckIcon :size="20" />
				<span class="viewer__rotated-label">{{ t('Rotation saved') }}</span>
			</span>
		</Transition>

		<!-- Where apps keep their settings, floating as there is no navigation -->
		<NcButton
			v-if="hasSettings"
			class="viewer__settings"
			variant="tertiary"
			:aria-label="t('Viewer settings')"
			:title="t('Viewer settings')"
			@click="settingsOpen = true">
			<template #icon>
				<CogOutlineIcon :size="20" />
			</template>
		</NcButton>
		<ViewerSettings v-if="settingsOpen" v-model:open="settingsOpen" />
	</NcModal>

	<!-- Editing overlay, rendered at the viewer level (not inside the handler
	     custom element) so its close/save events reach the viewer directly. -->
	<ImageEditor
		v-if="editing && currentFile && canEdit"
		ref="imageEditor"
		:file="currentFile"
		:source="editedSources[currentFile.source]"
		:saveLocal="saveLocalEdit"
		@saved="onEditSaved"
		@close="editing = false" />

	<!-- In-viewer rename dialog: the Files rename action edits the file-list row,
	     which the viewer does not host, so we rename here instead. -->
	<NcDialog
		:open="renameDialogOpen"
		:name="t('Rename file')"
		size="small"
		:buttons="renameButtons"
		@update:open="renameDialogOpen = $event">
		<form @submit.prevent="submitRename">
			<NcTextField
				v-model="renameValue"
				:label="t('New name')"
				labelVisible />
		</form>
	</NcDialog>
</template>

<script setup lang="ts">
import type { IFile, IFolder, INode, IView } from '@nextcloud/files'
import type { IFileAction } from '@nextcloud/files'
import type { ComponentPublicInstance } from 'vue'
import type { IHandler } from '../handlers.ts'
import type { ViewerEventMap } from '../session.ts'
import type { CompareOptions, ComparisonView, ViewerAPI, ViewerOptions } from '../viewer.ts'

import axios from '@nextcloud/axios'
import { showError } from '@nextcloud/dialogs'
import { emit, subscribe, unsubscribe } from '@nextcloud/event-bus'
import { FileType, Permission } from '@nextcloud/files'
import { loadState } from '@nextcloud/initial-state'
import { useHotKey } from '@nextcloud/vue/composables/useHotKey'
import { useIsMobile } from '@nextcloud/vue/composables/useIsMobile'
import debounce from 'debounce'
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, toRaw, triggerRef, useTemplateRef, watch } from 'vue'
import NcActionButton from '@nextcloud/vue/components/NcActionButton'
import NcBlurHash from '@nextcloud/vue/components/NcBlurHash'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcDialog from '@nextcloud/vue/components/NcDialog'
import NcEmptyContent from '@nextcloud/vue/components/NcEmptyContent'
import NcIconSvgWrapper from '@nextcloud/vue/components/NcIconSvgWrapper'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcModal from '@nextcloud/vue/components/NcModal'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import ChevronLeft from 'vue-material-design-icons/ChevronLeft.vue'
import CogOutlineIcon from 'vue-material-design-icons/CogOutline.vue'
import CompareHorizontalIcon from 'vue-material-design-icons/CompareHorizontal.vue'
import DockRight from 'vue-material-design-icons/DockRight.vue'
import DownloadIcon from 'vue-material-design-icons/Download.vue'
import FileAlertOutlineIcon from 'vue-material-design-icons/FileAlertOutline.vue'
import FileCompareIcon from 'vue-material-design-icons/FileCompare.vue'
import FullscreenIcon from 'vue-material-design-icons/Fullscreen.vue'
import FullscreenExitIcon from 'vue-material-design-icons/FullscreenExit.vue'
import PencilIcon from 'vue-material-design-icons/Pencil.vue'
import RotateLeftIcon from 'vue-material-design-icons/RotateLeft.vue'
import TrashCanOutlineIcon from 'vue-material-design-icons/TrashCanOutline.vue'
import { useRotation } from '../composables/useRotation.ts'
import { useViewerActions } from '../composables/useViewerActions.ts'
import { useViewerSettings } from '../composables/useViewerSettings.ts'
import { getHandlers, isHandlerEnabled } from '../handlers.ts'
import { getHandlerForFile } from '../helpers/handlerHelper.ts'
import { fetchFolderContent } from '../services/dav.ts'
import { logger } from '../services/logger.ts'
import { reportOpened } from '../services/opened.ts'
import { dispatchViewerEvent, ViewerSession } from '../session.ts'
import { prepareDownload } from '../utils/beforeDownload.ts'
import { canDownload } from '../utils/canDownload.ts'
import { initHandlerElement } from '../utils/customElements.ts'
import { restoreTitle, setViewerTitle } from '../utils/documentTitle.ts'
import { emittedValue, toError } from '../utils/handlerEvents.ts'
import { t } from '../utils/l10n.ts'
import { isLegacyServer } from '../utils/legacyServer.ts'
import { videoPosters } from '../utils/livePhotoUtils.ts'
import { isLocalFile, saveLocalFile } from '../utils/localFile.ts'
import { blurhash, fitInto, photoSize } from '../utils/photoMetadata.ts'
import { renameFile } from '../utils/rename.ts'
import { getViewer } from '../viewer.ts'

defineOptions({ name: 'ViewerModal' })

// The image editor is a large, canvas-based dependency; load it only when needed.
const ImageEditor = defineAsyncComponent(() => import('../components/ImageEditor.vue'))
const ViewerSettings = defineAsyncComponent(() => import('../components/ViewerSettings.vue'))

let resizeObserver = null as ResizeObserver | null
// $el is only an element while the modal is shown, a comment node otherwise.
const modal = useTemplateRef<{ $el: Node }>('modal')
const height = ref(0)
const width = ref(0)

// State
const loading = ref(true)
const errorString = ref<string | null>(null)
// Number of handler components still loading before the spinner is hidden.
// 1 for a normal open, 2 while comparing two files side by side.
const pendingLoads = ref(0)
// Whether the files next to the one shown are to be preloaded once it has loaded
let neighboursDue = false
// Bumped to force the current handler to remount (e.g. after an edit save).
const reloadKey = ref(0)
// The version of the file shown that its element was mounted with
let shownVersion: string | undefined

/** How long a load runs before the viewer says it is still at it */
const SLOW_LOADING_MS = 5000

// Set once a load has run for a while, so the spinner is not all there is
const slowLoading = ref(false)
let slowLoadingTimer: ReturnType<typeof setTimeout> | undefined
watch(loading, (isLoading) => {
	clearTimeout(slowLoadingTimer)
	slowLoading.value = false
	if (isLoading) {
		slowLoadingTimer = setTimeout(() => {
			slowLoading.value = true
		}, SLOW_LOADING_MS)
	}
}, { immediate: true })
onUnmounted(() => clearTimeout(slowLoadingTimer))

// Object URLs of freshly edited images, by source, shown without refetching.
// Not by file id: every version of a file shares it, and an older version
// would otherwise show the edit made to the current one.
const editedSources = ref<Record<string, string>>({})

const canSwipe = ref(true)
const isFullscreen = ref(false)
const editing = ref(false)
const lightBackdrop = ref(false)
// The element of the handler showing the file
const handlerElement = useTemplateRef<HTMLElement>('handlerElement')
// The handler asked for the user's own theme, backdrop and header included
const followsTheme = ref(false)
const slideshowRunning = ref(false)
// Whether the current handler is playing media, which the slideshow waits for
const playing = ref(false)

// Sidebar handling
const sidebarPosition = ref(0)
const isSidebarShown = computed(() => sidebarPosition.value > 0)
const trapSidebar = ref<HTMLElement | null>(null)
// The editor is drawn over the modal rather than inside it, and the modal's
// focus trap would otherwise take every focus back: the editor's text field
// could never be typed in, and a key meant for it reached the modal instead.
const imageEditor = useTemplateRef<ComponentPublicInstance>('imageEditor')
const trapElements = computed(() => [trapSidebar.value, imageEditor.value?.$el as HTMLElement | undefined]
	.filter((element): element is HTMLElement => element instanceof HTMLElement))
/** Body class that expands the Files sidebar to full height next to the viewer. */
const SIDEBAR_FULLSCREEN_CLASS = 'viewer--sidebar-fullscreen'
// Between the two files side by side, in pixels: each one has half of what is
// left, or two pictures limited by their width overflowed the viewer
const COMPARISON_GAP = 8

// Current context
const currentFile = ref<IFile>()
// The source the element shown was mounted for. The update of a renamed file
// is swapped in without changing it, so the element is not rebuilt for a name
const mountedSource = ref<string>()
let swapping = false
// Sync, for the swap to be told apart from showing another file
watch(() => currentFile.value?.source, (source) => {
	if (swapping) {
		return
	}
	shownVersion = currentFile.value?.attributes?.etag
	mountedSource.value = source
}, { flush: 'sync' })
const currentFileList = ref<IFile[]>([])
// Every file opened with the one shown, before the list kept those its
// handler shows: a video's subtitles are files no handler opens
const openedFiles = ref<IFile[]>([])
const currentHandler = ref<IHandler>()

/**
 * The handler the opener asked for by id, if it did.
 *
 * Kept for as long as the viewer stays on that list, because
 * `getHandlerForFile` answers with the first handler that takes a file,
 * which is not the one that was asked for.
 */
const forcedHandler = ref<IHandler>()

/**
 * The handler a file is shown with: the forced one for as long as it takes
 * the file, and otherwise the first handler that does.
 *
 * @param file - The file to be shown
 */
function handlerFor(file: IFile): IHandler | undefined {
	if (forcedHandler.value !== undefined && isHandlerEnabled(forcedHandler.value, [file])) {
		return forcedHandler.value
	}
	return getHandlerForFile(file)
}

// Comparison context (compare API)
const comparisonFile = ref<IFile>()
const comparisonHandler = ref<IHandler>()
const isComparing = computed(() => !!comparisonFile.value)
// How the two files are compared, kept until the viewer closes
const comparisonView = ref<ComparisonView>('side-by-side')
// Both files compared, the older one first, for each element to know
// what it is compared with
const comparedFiles = computed(() => [comparisonFile.value, currentFile.value].filter((file) => file !== undefined))
// An element is mounted again for every comparison, as it is for every file
// in the single file view, so handlers can load in `onMounted`, and on a retry
// or a new version of the file like the single file view's
const comparisonKey = computed(() => [...comparedFiles.value.map((file) => file.source), reloadKey.value].join('\n'))
// Only a handler showing both files can show what changed from one to the
// other, and only for files it says it can
const offerDifferences = computed(() => {
	const handler = currentHandler.value
	if (!isComparing.value || handler?.canShowDifferences === undefined || handler.id !== comparisonHandler.value?.id) {
		return false
	}
	try {
		return handler.canShowDifferences(comparedFiles.value) === true
	} catch (error) {
		logger.error(`The ${handler.id} handler could not tell whether it can show the differences`, { error })
		return false
	}
})
const showsDifferences = computed(() => offerDifferences.value && comparisonView.value === 'differences')

/**
 * Show the current file again after it failed: the handler is remounted
 * and gets a fresh start.
 */
function retry() {
	errorString.value = null
	loading.value = true
	pendingLoads.value = isComparing.value && !showsDifferences.value ? 2 : 1
	reloadKey.value++
}

/**
 * What to show of a picture while it loads: its blurhash, at the size it
 * will be shown at. Only for a picture whose size is known, as a blurhash
 * says nothing of its proportions.
 */
const placeholder = computed(() => {
	const file = currentFile.value
	if (!file || isComparing.value || width.value === 0) {
		return undefined
	}
	const hash = blurhash(file)
	const size = photoSize(file)
	if (hash === undefined || size === undefined) {
		return undefined
	}
	return { hash, ...fitInto(size, width.value, height.value) }
})

/**
 * Switch between the files side by side and their differences in one view.
 */
function toggleDifferences() {
	comparisonView.value = showsDifferences.value ? 'side-by-side' : 'differences'
	// The elements of the other view are new, and load again
	loading.value = true
	pendingLoads.value = showsDifferences.value ? 1 : 2
}

/**
 * The formats the image editor writes back as they came. Anything else would
 * be saved as PNG under its old name: an animated GIF flattened, an SVG or a
 * HEIC holding PNG bytes. Some it could not even read, as browsers do not
 * decode HEIC or TIFF.
 */
const EDITABLE_MIMES = ['image/jpeg', 'image/png', 'image/webp']

const isMobile = useIsMobile()

// Admins can turn off what is not usable with assistive technology, which
// the image editor is not
const nonAccessibleFeatures = loadState<Record<string, unknown>>('core', 'config', {})['enable_non-accessible_features'] !== false

/**
 * Whether the viewer offers to edit the current file.
 *
 * The handler has to edit its own file type, and the editor has to write the
 * format back as it came. The file has to be one this user may write and
 * download: offering it on a file that cannot be written means an edit that
 * only fails on save, and on one that may not be downloaded an editor with
 * nothing to load. Not while comparing two files, nor on a phone, where the
 * editor does not fit, nor where an admin turned off features that are not
 * accessible.
 */
const canEdit = computed(() => {
	const file = currentFile.value
	return currentHandler.value?.canEdit === true
		&& file !== undefined
		&& EDITABLE_MIMES.includes(file.mime ?? '')
		&& ((file.permissions ?? Permission.NONE) & Permission.UPDATE) !== 0
		&& canDownload(file)
		&& !isComparing.value
		&& !isMobile.value
		&& nonAccessibleFeatures
})

// Turning the picture on screen, written back to the file shortly after.
// The version written is the one on screen, as the turn already is, unless
// the user has moved on: then nothing reloads for it anyway
const { canRotate, rotateLeft, turns } = useRotation(currentFile, (node) => {
	if (syncShownFile(node)) {
		showRotationSaved()
	}
})

// How long the check that a turn was written stays, in milliseconds
const ROTATION_SAVED_MS = 1200
const rotationSaved = ref(false)
let rotationSavedTimer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(rotationSavedTimer))

/**
 * Say briefly that the turn is in the file, as nothing else on screen
 * changes once it is.
 */
function showRotationSaved() {
	clearTimeout(rotationSavedTimer)
	rotationSaved.value = true
	rotationSavedTimer = setTimeout(() => {
		rotationSaved.value = false
	}, ROTATION_SAVED_MS)
}

// Rotating or editing a picture the user cannot see yet, or that failed to
// show, would write changes to it blind
const shown = computed(() => !loading.value && !errorString.value)
// Neither while comparing: the turn would go to one side of the pair only
const offerRotate = computed(() => canRotate.value && shown.value && !editing.value && !isComparing.value)
const offerEdit = computed(() => canEdit.value && shown.value && !editing.value)

// The slideshow holds while the file shown is not there yet, rather than
// counting its loading time against the delay: a video slow to start was
// skipped before it ever played, and a slow picture shown for less than
// the delay. It also holds while editing, and while media plays, so a video
// is watched to its end (nextcloud/viewer#39)
const slideshowPaused = computed(() => editing.value || playing.value || loading.value)

// What the opener asked for, or nothing at all: every read of this falls
// back to the default of that one option, and the service fills in the rest
// for a caller that passes no options (see defaultViewerOptions).
const currentOptions = ref<ViewerOptions>({})

// Every opening since the viewer last opened, to tell once it closes.
// Opening over a viewer that is still open replaces what is shown but does
// not end the earlier opening: telling it the viewer closed then would let
// the Files app unwind its history and close what was just opened.
const sessions = new Set<ViewerSession>()
// The latest opening, the one told of the file shown and of editing
let currentSession: ViewerSession | undefined

/**
 * Start an opening, for the page that asked for it.
 */
function beginSession(): ViewerSession {
	// A viewer opened afresh owes nothing to whoever opened it before
	if (currentFile.value === undefined) {
		sessions.clear()
	}
	currentSession = new ViewerSession()
	sessions.add(currentSession)
	return currentSession
}

/**
 * Who hears of a download first: the handler's element, the latest opening,
 * and any page listening to the viewer.
 */
function downloadTargets(): (EventTarget | null | undefined)[] {
	return [handlerElement.value, currentSession, getViewer()]
}

/**
 * Tell the latest opening, and any page listening to the viewer.
 *
 * @param type - The event
 * @param detail - Its values
 */
function notify<K extends 'update:file' | 'update:editing'>(type: K, ...detail: ViewerEventMap[K]['detail']) {
	for (const target of [currentSession, getViewer()]) {
		if (target !== undefined) {
			dispatchViewerEvent(target, type, ...detail)
		}
	}
}

// The sidebar resolves a file by its dav source, so it can only be offered
// for a file the Files app can find there.
const canOpenSidebar = computed(() => currentOptions.value.enableSidebar !== false)
// Offered for a file shown beside no sidebar yet
const offerSidebar = computed(() => !isSidebarShown.value && currentFile.value !== undefined && canOpenSidebar.value)

// The header actions shown as buttons rather than in the menu, which are the
// first ones: rotate and edit where offered, then full screen and the
// sidebar, which are about the viewer rather than the file. On a phone the
// header has no room for them, and full screen is the screen already
const inlineActions = computed(() => (offerRotate.value ? 1 : 0)
	+ (offerEdit.value ? 1 : 0)
	+ (isMobile.value ? 0 : 1 + (offerSidebar.value ? 1 : 0)))

// Tags whose element a handler's onInit() has defined. The registry itself
// is not reactive, so this is what tells the template it may render them.
const loadedTags = ref(new Set<string>())

/**
 * Whether a handler's element can be rendered yet.
 *
 * Rendered before its tag is defined, the element gets its bindings as
 * attributes and loses them when it upgrades, so one that comes from
 * `onInit()` waits for it.
 *
 * @param handler - The handler about to be rendered
 */
function elementReady(handler?: IHandler): boolean {
	return handler !== undefined
		&& (handler.onInit === undefined || loadedTags.value.has(handler.tagName) || window.customElements.get(handler.tagName) !== undefined)
}

watch([currentHandler, comparisonHandler], (handlers) => {
	for (const handler of handlers) {
		if (handler === undefined || elementReady(handler)) {
			continue
		}
		initHandlerElement(handler).then(() => {
			loadedTags.value = new Set([...loadedTags.value, handler.tagName])
		}, (error: unknown) => {
			logger.error('Could not initialize a handler', { handler: handler.id, error })
			onError(error)
		})
	}
// Synchronous: closing and reopening with the same handler in one tick is a
// change a deferred watcher would not see, and the retry after a failed
// load would never happen
}, { immediate: true, flush: 'sync' })

// Files actions rendered in the viewer menu (download, delete, …), linked to
// the Files actions and run with the view/folder forwarded by the opener.
const { actions: fileActions, enabledSubmenuActions, hasContext: hasFilesContext, isValidMenu, actionLabel, actionIcon, execAction } = useViewerActions(
	() => currentFile.value as IFile | undefined,
	() => currentFileList.value as IFile[],
	() => currentOptions.value.view as IView | undefined,
	() => currentOptions.value.folder as IFolder | undefined,
)

// The Files actions need the view and folder the opener was in, which only
// the Files app passes. Opened from anywhere else (Photos, Talk, the
// versions tab, an app's own page), the viewer offers its own Download and
// Delete, as it always did
const canDownloadFile = computed(() => currentFile.value !== undefined
	&& !isComparing.value
	&& (currentFile.value.permissions & Permission.READ) !== 0
	&& canDownload(currentFile.value))
const canDeleteFile = computed(() => currentFile.value !== undefined
	&& !isComparing.value
	&& (currentFile.value.permissions & Permission.DELETE) !== 0)

/**
 * Download a file through the browser, once the handler showing it is done
 * with it.
 *
 * @param file - The file shown
 */
async function downloadFile(file: IFile) {
	if (!await prepareDownload(downloadTargets(), file)) {
		return
	}
	const link = document.createElement('a')
	link.href = file.encodedSource
	link.download = file.basename
	document.body.append(link)
	link.click()
	link.remove()
}

/**
 * Delete a file. Announced like a deletion from the Files app, which is what
 * moves the viewer on to the next file, or closes it after the last.
 *
 * @param file - The file shown
 */
async function deleteFile(file: IFile) {
	try {
		await axios.delete(file.encodedSource)
		emit('files:node:deleted', file)
	} catch (error) {
		logger.error('Could not delete the file', { file, error })
		showError(t('Could not delete "{name}"', { name: file.displayname }))
	}
}

const RENAME_ACTION_ID = 'rename'
const DOWNLOAD_ACTION_ID = 'download'

/**
 * The Files action with that id, if the opener gave the Files actions their
 * context and it is offered for the file shown.
 *
 * @param id - The action id, as the Files app registers it
 */
function filesAction(id: string): IFileAction | undefined {
	return hasFilesContext.value ? fileActions.value.find((action) => action.id === id) : undefined
}

// The old viewer's shortcuts, through the Files actions where the opener
// gave them their context: they know what the viewer does not, a received
// share left rather than deleted, the confirmations Files asks for. The
// viewer's own only where there are none. Registered for the whole page,
// so they only act, and only keep the browser from saving the page, while
// a file is shown
useHotKey('s', (event) => {
	if (currentFile.value === undefined || editing.value) {
		return
	}
	event.preventDefault()
	const action = filesAction(DOWNLOAD_ACTION_ID)
	if (action !== undefined) {
		runDownloadAction(action)
	} else if (canDownloadFile.value) {
		downloadFile(currentFile.value)
	}
}, { ctrl: true, allowInModal: true })
useHotKey('Delete', (event) => {
	if (currentFile.value === undefined || editing.value) {
		return
	}
	const action = filesAction('delete')
	if (action === undefined && !canDeleteFile.value) {
		return
	}
	event.preventDefault()
	if (action !== undefined) {
		execAction(action)
	} else {
		deleteFile(currentFile.value)
	}
}, { ctrl: true, allowInModal: true })
useHotKey('e', (event) => {
	if (currentFile.value === undefined || editing.value) {
		return
	}
	event.preventDefault()
	if (offerEdit.value) {
		editing.value = true
	}
}, { ctrl: true, allowInModal: true })
// The settings, which list these shortcuts, on ? as in the Files app. Not on
// a server older than the library, which has a viewer of its own and keeps
// none of them
const hasSettings = !isLegacyServer()
const settingsOpen = ref(false)
const { slideshowDelay } = useViewerSettings()
useHotKey('?', (event) => {
	if (!hasSettings || currentFile.value === undefined || editing.value) {
		return
	}
	event.preventDefault()
	settingsOpen.value = true
}, { allowInModal: true })

// F for full screen, as the old Gallery had it (nextcloud/viewer#406). A
// plain key, which useHotKey leaves alone while typing in a field
useHotKey('f', (event) => {
	if (currentFile.value === undefined || editing.value) {
		return
	}
	event.preventDefault()
	toggleFullScreen()
}, { allowInModal: true })
// D for the differences between the two files compared, and back
useHotKey('d', (event) => {
	if (!offerDifferences.value) {
		return
	}
	event.preventDefault()
	toggleDifferences()
}, { allowInModal: true })

// The parent action whose submenu is currently open in the menu, if any.
const openedSubmenu = ref<IFileAction | null>(null)

// Stable Files action ids the viewer handles itself instead of delegating,
// because their default UI lives on the (hidden) file-list row.

// Rename dialog state
const renameDialogOpen = ref(false)
const renameValue = ref('')

/**
 * Handle a click on a menu action: open its submenu if it has one, otherwise
 * run it.
 *
 * @param action - The clicked file action
 */
function onActionClick(action: IFileAction) {
	if (isValidMenu(action)) {
		openedSubmenu.value = action
		return
	}
	handleAction(action)
}

/**
 * Go back from a submenu to the top-level menu.
 */
function onBackToMenuClick() {
	openedSubmenu.value = null
}

/**
 * Run a viewer menu action. The rename action is intercepted and handled with
 * an in-viewer dialog; everything else is delegated to the Files action.
 *
 * @param action - The file action to run
 */
function handleAction(action: IFileAction) {
	openedSubmenu.value = null
	if (action.id === RENAME_ACTION_ID) {
		openRenameDialog()
		return
	}
	if (action.id === DOWNLOAD_ACTION_ID) {
		runDownloadAction(action)
		return
	}
	execAction(action)
}

/**
 * Run the Files download action, once the handler showing the file is done
 * with it.
 *
 * @param action - The Files download action
 */
async function runDownloadAction(action: IFileAction) {
	if (currentFile.value !== undefined && !await prepareDownload(downloadTargets(), currentFile.value)) {
		return
	}
	execAction(action)
}

const renameButtons = computed(() => [
	{
		label: t('Cancel'),
		callback: () => {
			renameDialogOpen.value = false
		},
	},
	{
		label: t('Rename'),
		variant: 'primary' as const,
		callback: submitRename,
	},
])

/**
 * Open the rename dialog prefilled with the current file name.
 */
function openRenameDialog() {
	if (!currentFile.value) {
		return
	}
	renameValue.value = currentFile.value.basename
	renameDialogOpen.value = true
}

/**
 * Perform the rename of the current file.
 */
async function submitRename() {
	const file = currentFile.value
	if (!file) {
		return
	}
	try {
		await renameFile(file, renameValue.value)
		// The node is mutated in place; force the header/name to re-read it.
		triggerRef(currentFile)
		triggerRef(currentFileList)
		renameDialogOpen.value = false
	} catch (error) {
		showError((error as Error).message)
	}
}

/**
 * When a file is deleted (by the delete action or elsewhere), drop it from the
 * viewer list and move to the next file, then the previous, then close if the
 * list is now empty.
 *
 * @param node - The deleted node
 */
function onNodeDeleted(node: INode) {
	const index = currentFileList.value.findIndex((file) => isSameFile(node, file))
	if (index === -1) {
		return
	}

	const wasCurrent = isSameFile(node, currentFile.value)
	currentFileList.value = currentFileList.value.filter((_, i) => i !== index)

	if (!wasCurrent) {
		return
	}

	if (currentFileList.value.length === 0) {
		close()
		return
	}

	// Same index now points to the former next file; clamp to the last one when
	// the deleted file was at the end (i.e. fall back to the previous file).
	const newFile = currentFileList.value[Math.min(index, currentFileList.value.length - 1)] as IFile
	showFile(newFile)
	// Told like any move to another file: the Files app takes the file out
	// of its URL when it is deleted, and puts the one shown back in from
	// here, or a reload does not reopen it and closing does not unwind
	notify('update:file', newFile)
	preloadNeighbors()
}

/**
 * Whether two nodes are the same file, at the same place: by their source.
 *
 * Not by their id, which a file shares with its older versions, and with
 * itself where it is mounted twice, as a share of a folder and of a folder
 * in it are. A file renamed or moved is told by `files:node:moved`, which
 * gives where it was.
 *
 * @param a - A node
 * @param b - Another node
 */
function isSameFile(a: INode, b: INode | undefined): boolean {
	return a.source === b?.source
}

/**
 * Take a node as the file shown, at the version on screen.
 *
 * What the handler, or the viewer itself, says once it has written the file
 * it shows: the update announced for that write then brings nothing new.
 *
 * @param node - The file shown, as written
 * @return Whether it is the file shown
 */
function syncShownFile(node: INode): boolean {
	if (node.type !== FileType.File || !isSameFile(node, currentFile.value)) {
		return false
	}
	swapping = true
	currentFile.value = node as IFile
	swapping = false
	shownVersion = node.attributes?.etag
	currentFileList.value = currentFileList.value.map((file) => isSameFile(node, file) ? node as IFile : file)
	return true
}

/**
 * When a file is updated, show the updated node.
 *
 * The element showing it is kept for an update that brings nothing new to
 * show: a name, a favourite, the version already on screen, which is what a
 * handler that wrote the file said with `update:file`. Another version, from
 * anywhere else, is shown afresh by mounting the element again.
 *
 * @param node - The updated node
 */
function onNodeUpdated(node: INode) {
	if (node.type !== FileType.File) {
		return
	}
	const shown = currentFile.value
	const version = node.attributes?.etag
	// Text announces each of its own saves at the version it opened: nothing
	// new to show, and remounting would rebuild the editor under the user
	const sameVersion = version !== undefined && version === shownVersion
	if (!syncShownFile(node)) {
		// A neighbour renamed or changed elsewhere is swapped in, or stepping
		// to it would show it from the node it had when the viewer opened
		currentFileList.value = currentFileList.value.map((file) => isSameFile(node, file) ? node as IFile : file)
		return
	}
	if (sameVersion) {
		return
	}
	releaseEditedSource(shown!.source)
	reloadKey.value++
}

/**
 * When a file is renamed or moved, show it under its new name.
 *
 * Only the name changed, so the element showing it is kept. The node may
 * have been renamed in place already, when it is the one the viewer holds,
 * so it is looked for at its new place too.
 *
 * @param moved - The moved node, and where it was
 * @param moved.node - The node, at its new place
 * @param moved.oldSource - Where it was
 */
function onNodeMoved({ node, oldSource }: { node: INode, oldSource: string }) {
	if (node.type !== FileType.File) {
		return
	}
	const isMoved = (file: IFile) => file.source === oldSource || isSameFile(node, file)
	if (currentFile.value !== undefined && isMoved(currentFile.value)) {
		swapping = true
		currentFile.value = node as IFile
		swapping = false
	}
	currentFileList.value = currentFileList.value.map((file) => isMoved(file) ? node as IFile : file)
}

/**
 * The handler wrote the file it shows, and hands over the node it wrote.
 *
 * @param reported - What the handler emitted
 */
function onHandlerFile(reported: unknown) {
	const file = emittedValue<IFile>(reported)
	if (file) {
		syncShownFile(file)
	}
}

/**
 * Hand the edit of a file made in the browser to the page keeping it, as
 * the viewer has nowhere to write it.
 *
 * @param blob - The edited image
 */
async function saveLocalEdit(blob: Blob): Promise<void> {
	await saveLocalFile([currentSession, getViewer()], currentFile.value!, blob)
}

/**
 * Show a just-saved edited image from its local object URL (no server refetch).
 *
 * @param source - The edited image as an object URL
 */
function onEditSaved(source: string) {
	const file = currentFile.value
	// A file made in the browser has no id, and is still the file shown
	if (file === undefined || (file.fileid === undefined && !isLocalFile(file))) {
		return
	}
	// Release a previous edit of the same file before replacing it.
	releaseEditedSource(file.source)
	// The editor wrote the node it was given, at its new version
	syncShownFile(file)
	editedSources.value = { ...editedSources.value, [file.source]: source }
}

/**
 * Release the edited image of one file, if it has one.
 *
 * @param source - The source of the file to forget the local edit of
 */
function releaseEditedSource(source: string) {
	if (!editedSources.value[source]) {
		return
	}
	URL.revokeObjectURL(editedSources.value[source]!)
	const remaining = { ...editedSources.value }
	delete remaining[source]
	editedSources.value = remaining
}

/**
 * Release every edited-image object URL and clear the map.
 */
function clearEditedSources() {
	for (const url of Object.values(editedSources.value)) {
		URL.revokeObjectURL(url)
	}
	editedSources.value = {}
}

/**
 * Set the editing state, used to sync the viewer with the `editing` URL param
 * (e.g. on browser back/forward). Only handlers that support editing can enter it.
 *
 * @param value - Whether the viewer should be in editing mode
 */
function setEditing(value: boolean) {
	editing.value = value && canEdit.value
}

// Reflect editing changes (Edit button, editor save/cancel) in the URL so a
// refresh reopens in the same state.
// Synchronous so leaving editing on close still reaches the opener, before
// close() ends its session.
watch(editing, (value) => {
	notify('update:editing', value)
}, { flush: 'sync' })

const modalName = computed(() => {
	if (isComparing.value) {
		// TRANSLATORS: Title of the viewer comparing two files, base being the older one
		return t('Comparing {base} and {file}', {
			base: comparisonFile.value?.displayname ?? '',
			file: currentFile.value?.displayname ?? '',
		})
	}
	return currentFile.value?.displayname || ''
})

/**
 * Show another file of the list, and wait for it as for any file opened.
 *
 * Stepping to a file is a load like opening one. Without this the file came
 * up half loaded with no spinner, "Still loading…" never showed, and a
 * slideshow counted the load against its delay, so a video slow to start was
 * skipped before it played (nextcloud/viewer#39).
 *
 * @param file - The file to show
 */
function showFile(file: IFile) {
	const isShown = file.source === currentFile.value?.source
	currentHandler.value = handlerFor(file)
	currentFile.value = file
	// The same file keeps its element, which says nothing new
	if (isShown) {
		return
	}
	errorString.value = null
	loading.value = true
	pendingLoads.value = 1
}

// The place in `steps` of the file shown, as last stepped to or opened on.
// Checked against the file before use: the list may have changed since
const shownStep = ref(-1)

// The files stepped through: the list but the pictures a video of it uses as
// its poster, which the video shows already. One opened on its own stays
const steps = computed(() => {
	const posters = videoPosters(currentFileList.value)
	return posters.size === 0
		? currentFileList.value
		: currentFileList.value.filter((file) => !posters.has(file.source) || file.source === currentFile.value?.source)
})

/**
 * Where the file shown is in the list the viewer steps through.
 *
 * By source rather than by identity: setting `currentFile` unwraps a node to
 * its raw object and wraps it in this copy's own reactivity, while the list
 * keeps the proxies it was handed. When the opener runs another copy of Vue
 * than the elected viewer, as the Files app does next to a viewer bundled
 * by an app, the two are different objects for the same node, and the
 * viewer found nothing to step to.
 */
function indexOfCurrent(): number {
	const source = currentFile.value?.source
	if (source === undefined) {
		return -1
	}
	// Where the viewer opened on it, or stepped to it: a list may hold the
	// same file twice, as Talk does for a file shared in two messages, and
	// its first place is not always the one shown
	if (steps.value[shownStep.value]?.source === source) {
		return shownStep.value
	}
	return steps.value.findIndex((file) => file.source === source)
}

const hasNext = computed(() => {
	const canLoop = currentOptions.value.canLoop ?? true
	const currentIndex = indexOfCurrent()
	if (currentIndex === -1) {
		return false
	}

	// If we are not allowed to loop and we are at the end,
	// we cannot go next
	if (currentIndex < steps.value.length - 1) {
		return true
	}

	// If we are allowed to loop and we are at the end,
	// we can go next if there is more than one file
	if (canLoop && currentIndex === steps.value.length - 1 && steps.value.length > 1) {
		return true
	}

	return false
})
const hasPrevious = computed(() => {
	const canLoop = currentOptions.value.canLoop ?? true
	const currentIndex = indexOfCurrent()
	if (currentIndex === -1) {
		return false
	}

	// If we are not allowed to loop and we are at the start,
	// we cannot go previous
	if (currentIndex > 0) {
		return true
	}

	// If we are allowed to loop and we are at the start,
	// we can go previous if there is more than one file
	if (canLoop && currentIndex === 0 && steps.value.length > 1) {
		return true
	}

	return false
})

const open: ViewerAPI['open'] = async (files, file, options, handlerId) => {
	const session = beginSession()
	await showFiles(files, file, options, handlerId)
	return session
}

/**
 * Show files, the latest opening's.
 *
 * @param files - The files to show
 * @param file - The one to show first
 * @param options - What the opener asked for
 * @param handlerId - The handler to show them with, if forced
 */
async function showFiles(files: IFile[], file?: IFile, options?: ViewerOptions, handlerId?: string): Promise<void> {
	logger.debug('Opening files', { files, file, options, handlerId })

	// Filter out any non-file files
	files = files.filter((n) => n.type === FileType.File)

	// Ensure we have at least one file to open
	if (files.length === 0 && !file) {
		logger.error('No files provided to open')
		errorString.value = t('No files were provided to open.')
		return
	}

	if (handlerId && !getHandlers().has(handlerId)) {
		logger.error('There is no handler matching the given handler ID')
		errorString.value = t('There was no plugin available to open this file.')
		return
	}

	// Slight adjustment: if there is a mismatch between
	// the provided file and the list of files
	if (!file) {
		file = files[0]
	} else {
		// The very node first, as a list may hold the same file twice. By
		// source then: a caller that looked the file up on its own, or a
		// folder listed for it, holds another object for the same file, and
		// it would have been listed twice
		const listed = files.find((node) => toRaw(node) === toRaw(file))
			?? files.find((node) => node.source === file!.source)
		if (listed) {
			file = listed
		} else {
			files = [file, ...files]
		}
	}

	// Last check, we need to have something to open
	if (!file) {
		logger.error('No file provided to open')
		errorString.value = t('No files were provided to open.')
		return
	}

	const handler = handlerId ? getHandlers().get(handlerId) : getHandlerForFile(file)
	if (!handler) {
		logger.error('No handler found for the given file', { file, files })
		errorString.value = t('There was no plugin available to open this file.')
		return
	}

	forcedHandler.value = handlerId ? handler : undefined

	/**
	 * Let's compute the current file list based on the current handler
	 * and its group. We only want to show files that can be handled
	 * by the same handler or handlers from the same group.
	 */
	openedFiles.value = files
	currentFileList.value = files.filter((f) => {
		const h = handlerFor(f)
		if (h === undefined) {
			return false
		}
		// Only group handlers that actually declare one, otherwise every handler
		// without a group would be considered part of the same one.
		return h.id === handler.id || (handler.group !== undefined && h.group === handler.group)
	})

	if (currentFileList.value.length === 0) {
		// Fallback to just the provided file
		currentFileList.value = [file]
	}

	if (currentFileList.value.length !== files.length) {
		logger.debug(`Found ${currentFileList.value.length} files for the current handler/group out of ${files.length} provided files`, {
			filtered: currentFileList.value,
			provided: files,
		})
	}

	// Opening what is already open is not a new load. The Files app asks
	// more than once — clicking a file, and again as the sidebar opens —
	// and the handler keeps the file it already has, so nothing would tell
	// us it had loaded a second time and the spinner would never go away.
	// By source, not by file id: every version of a file shares its id
	const isSameFile = currentFile.value?.source === file.source
		&& currentHandler.value?.id === handler.id
		&& comparisonFile.value === undefined

	comparisonFile.value = undefined
	comparisonHandler.value = undefined
	currentHandler.value = handler
	currentFile.value = file
	// The very one it was asked to open, where the list holds it twice
	shownStep.value = steps.value.findIndex((step) => toRaw(step) === toRaw(file))
	currentOptions.value = options ?? {} as ViewerOptions
	if (!isSameFile) {
		loading.value = true
		pendingLoads.value = 1
		// Only what was asked for: stepping through the others is browsing
		reportOpened(file)
	}
	// A failure to open something else earlier is not this file's problem
	errorString.value = null
	// Open straight into edit mode when requested (e.g. from an `editing=true` URL).
	editing.value = Boolean(options?.editing) && canEdit.value
	// A slideshow of one file has nowhere to go
	if (options?.startSlideshow && steps.value.length > 1) {
		slideshowRunning.value = true
	}

	onOpen()
	preloadNeighbors()
}

/**
 * The folder listing on its way, so it can be dropped when the viewer is
 * asked for something else. A big folder is a long request, and nobody is
 * waiting for the answer to one they have already navigated away from.
 */
let folderListing: AbortController | null = null

const openFolder: ViewerAPI['openFolder'] = async (folder, file, options, handlerId) => {
	const session = beginSession()
	await showFolder(folder, file, options, handlerId)
	return session
}

/**
 * Show the files of a folder, the latest opening's.
 *
 * @param folder - The folder to list
 * @param file - The one to show first
 * @param options - What the opener asked for
 * @param handlerId - The handler to show them with, if forced
 */
async function showFolder(folder: IFolder, file?: IFile, options?: ViewerOptions, handlerId?: string): Promise<void> {
	logger.debug('Opening folder', { folder, file, options, handlerId })
	loading.value = true

	if (handlerId && !getHandlers().has(handlerId)) {
		logger.error('There is no handler matching the given handler ID')
		errorString.value = t('We were not able to open the file.')
		return
	}

	if (!folder || folder.type !== FileType.Folder) {
		logger.error('The provided folder is not a directory', { folder })
		errorString.value = t('We were not able to open the file.')
		return
	}

	folderListing?.abort()
	folderListing = new AbortController()
	const { signal } = folderListing

	try {
		const files = await fetchFolderContent(folder, signal)
		return showFiles(files, file, options, handlerId)
	} catch (error) {
		if (signal.aborted) {
			logger.debug('Folder listing dropped, the viewer moved on', { folder })
			return
		}
		logger.error('Failed to fetch folder contents', { folder, error })
		errorString.value = t('We were not able to open the file.')
		return
	}
}

const compare: ViewerAPI['compare'] = async (file, base, options) => {
	const session = beginSession()
	await showComparison(file, base, options)
	return session
}

/**
 * Show a file compared with an older version of it, the latest opening's.
 *
 * @param file1 - The file
 * @param file2 - The older version it is compared with
 * @param options - The view to open on, and the handler to show them with
 */
async function showComparison(file1: IFile, file2: IFile, options?: CompareOptions): Promise<void> {
	const handlerId = options?.handlerId
	logger.debug('Comparing files', { file1, file2, options })

	if (handlerId && !getHandlers().has(handlerId)) {
		logger.error('There is no handler matching the given handler ID')
		errorString.value = t('We were not able to open the file.')
		return
	}

	if (!file1 || !file2 || file1.type !== FileType.File || file2.type !== FileType.File) {
		logger.error('Two files are required to compare', { file1, file2 })
		errorString.value = t('We were not able to open the file.')
		return
	}

	const handler1 = handlerId ? getHandlers().get(handlerId) : getHandlerForFile(file1)
	const handler2 = handlerId ? getHandlers().get(handlerId) : getHandlerForFile(file2)
	if (!handler1 || !handler2) {
		logger.error('No handler found for one of the files to compare', { file1, file2 })
		errorString.value = t('There was no plugin available to open this file.')
		return
	}

	// Comparing what is already compared is not a new load, as with opening
	// the file already open: the elements stay, and nothing would tell us
	// they had loaded a second time
	const wasShowingDifferences = showsDifferences.value
	const isSameComparison = currentFile.value?.source === file1.source
		&& comparisonFile.value?.source === file2.source
		&& currentHandler.value?.id === handler1.id
		&& comparisonHandler.value?.id === handler2.id

	// Comparison mode has no navigation, so we reset the slideshow context
	currentFileList.value = []
	openedFiles.value = []
	forcedHandler.value = undefined
	currentOptions.value = {} as ViewerOptions
	currentHandler.value = handler1
	currentFile.value = file1
	comparisonHandler.value = handler2
	comparisonFile.value = file2
	if (options?.view !== undefined) {
		comparisonView.value = options.view
	}
	if (!isSameComparison || showsDifferences.value !== wasShowingDifferences) {
		loading.value = true
		pendingLoads.value = showsDifferences.value ? 1 : 2
	}
	// A failure to open something else earlier is not this comparison's
	// problem, and the error is what the modal shows instead of the files.
	errorString.value = null

	onOpen()
}

/**
 * Handle Viewer opening to determine backdrop style.
 *
 * The viewer is dark unless the handler asks otherwise: a photo or a video
 * reads better against dark, and the room around it should not compete with
 * it. A handler showing something else, a document say, can ask for a light
 * backdrop, or for the user's own theme with 'default'.
 */
function onOpen() {
	const theme = currentHandler.value?.theme ?? 'dark'
	followsTheme.value = theme === 'default'
	lightBackdrop.value = theme === 'light' || (followsTheme.value && isThemeLight())
}

/**
 * Whether the user runs a light theme, the way the server's own styles tell.
 */
function isThemeLight(): boolean {
	return getComputedStyle(document.body).getPropertyValue('--background-invert-if-dark').trim() !== 'invert(100%)'
}

/**
 * Preload the previous and next files so navigation feels instant.
 * Uses the handler's optional preload function.
 */
function preloadNeighbors() {
	// Not while the file shown is still coming: its own requests go first
	if (loading.value) {
		neighboursDue = true
		return
	}
	neighboursDue = false

	const currentIndex = indexOfCurrent()
	if (currentIndex === -1) {
		return
	}

	const neighbors = [
		steps.value[currentIndex - 1],
		steps.value[currentIndex + 1],
	].filter((f): f is IFile => Boolean(f))

	for (const node of neighbors) {
		const handler = handlerFor(node)
		if (!handler?.preload) {
			continue
		}
		// Wrapped so a preload that throws synchronously, or returns no promise,
		// is a logged failure of the handler and not of the open
		Promise.resolve().then(() => handler.preload!(node, { width: width.value, height: height.value })).catch((error) => {
			logger.debug('Failed to preload neighbor file', { node, error })
		})
	}
}

/**
 * Handle successful loading of the current file
 * This is emitted by the handler web component
 */
function onLoad() {
	errorString.value = null
	pendingLoads.value = Math.max(0, pendingLoads.value - 1)
	if (pendingLoads.value === 0) {
		loading.value = false
		if (neighboursDue) {
			preloadNeighbors()
		}
	}
}

/**
 * Handle error while loading the current file
 * This is emitted by the handler web component
 *
 * @param reported What the handler emitted: the event, or the error itself
 */
function onError(reported: unknown) {
	const error = toError(emittedValue(reported), t('An unknown error occurred while loading the file.'))
	logger.error('Error while loading file in viewer', { error })
	loading.value = false
	pendingLoads.value = 0
	errorString.value = error.message
}

// Whether the file shown is on screen, for the handler's `shown`: set once the
// update is through, as `v-show` only lifts its `display: none` at its end,
// and a handler focusing its content on the change would focus nothing
const fileShown = ref(false)
watch(() => !loading.value && !errorString.value, async (shown) => {
	if (shown) {
		await nextTick()
	}
	fileShown.value = !loading.value && !errorString.value
}, { immediate: true })

// What had the keyboard when the viewer opened, given it back on close if
// nothing else took it: a handler that focused its content before the modal's
// focus trap started left the trap nothing to give it back to
let opener: HTMLElement | undefined
watch(() => !!currentFile.value || !!errorString.value, async (shown) => {
	if (shown) {
		const active = document.activeElement
		opener = active instanceof HTMLElement && active !== document.body ? active : undefined
		return
	}
	const returnTo = opener
	opener = undefined
	await nextTick()
	if (returnTo?.isConnected && (!document.activeElement || document.activeElement === document.body)) {
		returnTo.focus({ preventScroll: true })
	}
}, { flush: 'sync' })

// `update:canSwipe`, `update:editing`, `update:playing` and `update:file` are bound by hand rather than with
// v-on. A handler is a custom element, so its emits leave as DOM events under
// the name it declared, while v-on hyphenates the listener it is given
// (`update:canSwipe` becomes `update:can-swipe`) and then matches nothing.

watch(handlerElement, (element, previous) => {
	if (previous) {
		previous.removeEventListener('update:canSwipe', onCanSwipe)
		previous.removeEventListener('update:editing', onHandlerEditing)
		previous.removeEventListener('update:playing', onPlaying)
		previous.removeEventListener('update:file', onHandlerFile)
	}
	if (element) {
		element.addEventListener('update:canSwipe', onCanSwipe)
		element.addEventListener('update:editing', onHandlerEditing)
		element.addEventListener('update:playing', onPlaying)
		element.addEventListener('update:file', onHandlerFile)
	}
	// Whatever the previous handler was playing left with it
	playing.value = false
})

/**
 * A handler reporting whether the viewer may swipe to the next file. Handlers
 * with their own gestures, such as the video controls, turn it off.
 *
 * @param reported - What the handler emitted
 */
function onCanSwipe(reported: unknown) {
	// Anything but an explicit false leaves swiping on, so a handler emitting
	// nothing cannot trap the user on one file.
	canSwipe.value = emittedValue<boolean>(reported) !== false
}

/**
 * A handler reporting that it left, or entered, editing mode by itself.
 *
 * @param reported - What the handler emitted
 */
function onHandlerEditing(reported: unknown) {
	setEditing(emittedValue<boolean>(reported) === true)
}

/**
 * A handler reporting that it started, or stopped, playing media.
 *
 * @param reported - What the handler emitted
 */
function onPlaying(reported: unknown) {
	playing.value = emittedValue<boolean>(reported) === true
}

/**
 * Close the viewer and reset state
 */
function close() {
	// Leave editing first, so the opener hears of it before its session ends
	editing.value = false
	restoreTitle()
	if (document.fullscreenElement) {
		document.exitFullscreen().catch(() => {
			// Nothing to do: the page is simply left as the browser has it
		})
	}
	for (const target of [...sessions, getViewer()]) {
		dispatchViewerEvent(target, 'close')
	}
	sessions.clear()
	currentSession = undefined
	currentFile.value = undefined
	currentFileList.value = []
	openedFiles.value = []
	currentHandler.value = undefined
	forcedHandler.value = undefined
	comparisonFile.value = undefined
	comparisonHandler.value = undefined
	comparisonView.value = 'side-by-side'
	currentOptions.value = {} as ViewerOptions
	errorString.value = null
	// Reset transient UI state so it never leaks into the next open
	loading.value = true
	canSwipe.value = true
	slideshowRunning.value = false
	playing.value = false
	pendingLoads.value = 0
	neighboursDue = false
	openedSubmenu.value = null
	folderListing?.abort()
	clearEditedSources()
	// Restore the app header when closing (the sidebar may still be open).
	document.body.classList.remove(SIDEBAR_FULLSCREEN_CLASS)
}

/**
 * Go to the next file in the list if possible
 */
async function next() {
	const canLoop = currentOptions.value.canLoop ?? true
	const currentIndex = indexOfCurrent()
	let newIndex = currentIndex + 1

	if (currentIndex === -1) {
		logger.error('Current file not found in the file list', { currentFile: currentFile.value, fileList: steps.value })
		return
	}

	// If we are not allowed to loop and we are at the end, do nothing
	if (!canLoop && currentIndex >= steps.value.length - 1) {
		// We are at the end and cannot loop, do nothing
		return
	}

	// If we are allowed to loop and we are at the end, go to the start
	if (canLoop && newIndex >= steps.value.length) {
		newIndex = 0
	}

	const newFile = steps.value[newIndex] as IFile
	// Should not happen™, but just in case
	if (!newFile) {
		logger.error('Next file not found in the file list', { newIndex, fileList: steps.value })
		return
	}

	shownStep.value = newIndex
	showFile(newFile)
	notify('update:file', newFile)
	preloadNeighbors()
}

// Whether more files are being asked for, so reaching the end twice in a
// row asks once
let loadingMore = false

/**
 * Ask the opener for more files once the last one is shown, however it got
 * there: opened on it, stepped onto it either way, or left on it by a
 * deletion. Only on the way forward did it before, so a viewer opened on
 * the last file of a long list had nowhere to go.
 */
async function loadMoreAtEnd() {
	const loadMore = currentOptions.value.loadMore
	const isLast = currentFile.value !== undefined && indexOfCurrent() === steps.value.length - 1
	if (loadMore === undefined || !isLast || loadingMore) {
		return
	}
	loadingMore = true
	try {
		const moreFiles = await loadMore()
		if (moreFiles.length > 0) {
			currentFileList.value = currentFileList.value.concat(moreFiles)
			openedFiles.value = openedFiles.value.concat(moreFiles)
		}
	} catch (error) {
		logger.error('Failed to load more files', { error })
	} finally {
		loadingMore = false
	}
}
watch(currentFile, loadMoreAtEnd)

/**
 * Go to the previous file in the list if possible
 */
function previous() {
	const canLoop = currentOptions.value.canLoop ?? true
	const currentIndex = indexOfCurrent()
	let newIndex = currentIndex - 1

	if (currentIndex === -1) {
		logger.error('Current file not found in the file list', { currentFile: currentFile.value, fileList: steps.value })
		return
	}

	// If we are not allowed to loop and we are at the start, do nothing
	if (!canLoop && currentIndex <= 0) {
		// We are at the start and cannot loop, do nothing
		return
	}

	// If we are allowed to loop and we are at the start, go to the end
	if (canLoop && newIndex < 0) {
		newIndex = steps.value.length - 1
	}

	const newFile = steps.value[newIndex] as IFile
	// Should not happen™, but just in case
	if (!newFile) {
		logger.error('Previous file not found in the file list', { newIndex, fileList: steps.value })
		return
	}

	shownStep.value = newIndex
	showFile(newFile)
	notify('update:file', newFile)

	preloadNeighbors()
}

/**
 * Show an already-loaded file by its id without firing navigation callbacks.
 * Used to sync the viewer to the browser history (back/forward) so the opener
 * never pushes a new history entry for a move it triggered itself.
 *
 * @param fileid - The id of the file to show
 */
function goTo(fileid: number) {
	const newFile = currentFileList.value.find((f) => f.fileid === fileid)
	if (!newFile) {
		logger.warn('Cannot go to file, not in the current list', { fileid })
		return
	}
	if (newFile.source === currentFile.value?.source) {
		return
	}

	showFile(newFile)
	preloadNeighbors()
}

/**
 * Open the Files sidebar for the current file.
 */
function showSidebar() {
	if (!currentFile.value) {
		return
	}

	followInSidebar(currentFile.value)
}

/**
 * Have the Files sidebar show a file.
 *
 * The whole node: the Files app finds it in its store by its source, and
 * fetches it by its path when it is not there, as for a file opened from
 * search, recent files or another app.
 *
 * @param file - The file to show in the sidebar
 */
function followInSidebar(file: IFile) {
	emit('viewer:sidebar:open', file)
}

/**
 * The Files sidebar, if it is on screen. It stays in the page while closed,
 * only hidden.
 */
function visibleSidebar(): Element | null {
	const sidebar = document.querySelector('aside.app-sidebar')
	return sidebar !== null && getComputedStyle(sidebar).display !== 'none' ? sidebar : null
}

/** The sidebar the viewer is making room for, while it is open. */
let sidebarElement: Element | null = null

/**
 * Measure where the sidebar begins, which is where the viewer has to end.
 */
function measureSidebar() {
	if (sidebarElement === null) {
		return
	}
	sidebarPosition.value = sidebarElement.getBoundingClientRect().left
}

/**
 * Handle app sidebar opening to adjust viewer size
 */
function onAppSidebarOpen() {
	sidebarElement = document.querySelector('aside.app-sidebar')
	if (sidebarElement) {
		trapSidebar.value = sidebarElement as HTMLElement
		measureSidebar()
		// The sidebar is resizable by hand, and the viewer has to follow it
		// there too, not only when the window itself changes
		resizeObserver?.observe(sidebarElement)
	}
	// Only expand the sidebar to full height when the viewer is actually open;
	// the sidebar is also opened from the plain files list, where the app header
	// must stay visible.
	if (currentFile.value) {
		document.body.classList.add(SIDEBAR_FULLSCREEN_CLASS)
	}
}

/**
 * Reset viewer size to default when app sidebar is closed
 */
function onAppSidebarClose() {
	if (sidebarElement) {
		resizeObserver?.unobserve(sidebarElement)
		sidebarElement = null
	}
	sidebarPosition.value = 0
	trapSidebar.value = null
	document.body.classList.remove(SIDEBAR_FULLSCREEN_CLASS)
}

// The Files app only says so when its sidebar opens. One already open when
// the viewer opens, details and file restored from the URL together, or the
// user paging with it open, have to be noticed here: room made for it, and
// the file shown passed on, rather than the viewer lying under a sidebar
// that still shows the file it was opened on
watch(currentFile, (file) => {
	if (file === undefined || visibleSidebar() === null) {
		return
	}
	// Also when the viewer heard it open while closed, and then left the
	// sidebar its usual height for lack of a file shown
	onAppSidebarOpen()
	if (canOpenSidebar.value) {
		followInSidebar(file)
	}
}, { flush: 'post' })

/**
 * The modal root, or null while the viewer shows no file.
 *
 * The modal renders a comment placeholder rather than an element as long as it
 * is hidden, so every lookup below it has to be guarded.
 */
function modalElement(): Element | null {
	const element = modal.value?.$el
	if (element instanceof Element) {
		return element
	}

	// The modal teleports its content to the body, leaving a comment behind as
	// `$el`, so fall back to looking the modal up by its class.
	return document.querySelector('.viewer__modal')
}

/**
 * Close viewer when clicking outside of the modal content
 *
 * @param event The mouse event
 */
function onClickOutside(event: Event) {
	// check if we clicked on the modal container directly and not on its children
	const content = modalElement()?.querySelector('.modal-container__content')
	if (event.target === content) {
		logger.debug('Clicked outside the viewer, closing viewer')
		close()
	}
}

/**
 * Update viewer dimensions on window resize
 */
function onViewerResize() {
	const modalContainer = modalElement()?.querySelector('.modal-container')
	height.value = modalContainer?.clientHeight || 0
	width.value = modalContainer?.clientWidth || 0
	// Measured once when it opened, it would stay where it was then, and the
	// viewer would end short of, or under, a sidebar that has since moved
	measureSidebar()
	logger.debug('Screen resized, updating viewer dimensions', { height: height.value, width: width.value })
}

/**
 * Measure the viewer once the modal container has been laid out.
 *
 * The container is only inserted after the modal root, so the first
 * measurement can still be zero - and the root covers the window from the
 * start, so observing it reports no resize to correct that later.
 *
 * @param {number} attempt - How many frames we already waited for a layout
 */
function measureModal(attempt = 0) {
	onViewerResize()
	if (width.value === 0 && attempt < 10) {
		requestAnimationFrame(() => measureModal(attempt + 1))
	}
}

/** The modal content the outside-click handler is bound to, while shown. */
let modalContent: Element | null = null

/**
 * Observe the modal and listen for clicks outside of the media.
 *
 * The modal only renders an element while a file is shown, so this runs on
 * every open instead of on mount.
 */
function attachModal() {
	const element = modalElement()
	if (element === null) {
		return
	}

	resizeObserver?.observe(element)
	modalContent = element.querySelector('.modal-container__content')
	modalContent?.addEventListener('click', onClickOutside)
	modalContent?.addEventListener('contextmenu', onContextMenu)
	logger.debug('Resize observer initialized for viewer')
}

/**
 * Toggle full screen.
 *
 * The whole document goes full screen rather than the modal, as the viewer
 * covers the page anyway and the browser's own chrome is what is in the way.
 */
async function toggleFullScreen() {
	if (document.fullscreenElement) {
		await document.exitFullscreen()
		return
	}
	await document.documentElement.requestFullscreen()
}

/**
 * Track full screen, which the user can also leave with Escape or the
 * browser's own control rather than the action.
 */
function onFullscreenChange() {
	isFullscreen.value = document.fullscreenElement !== null
}

/**
 * Refuse the context menu over a file that may not be downloaded.
 *
 * Hiding the download control is not enough on its own: the file is on
 * screen, and the browser's own menu offers to save it. A share that
 * forbids downloading should not be worked around with a right click.
 *
 * @param event the context menu event
 */
function onContextMenu(event: Event) {
	if (currentFile.value && !canDownload(currentFile.value)) {
		event.preventDefault()
	}
}

/**
 * Release what attachModal() registered.
 */
function detachModal() {
	resizeObserver?.disconnect()
	modalContent?.removeEventListener('click', onClickOutside)
	modalContent?.removeEventListener('contextmenu', onContextMenu)
	modalContent = null
}

// Listen to Viewer file changes to trigger resize
watch(currentFile, async (newFile, oldFile) => {
	// A submenu belongs to the previous file's action set; never carry it over.
	openedSubmenu.value = null
	// Here rather than on open, so paging to the next file retitles the page too
	if (newFile) {
		setViewerTitle(newFile.displayname)
	}
	if (newFile && !oldFile) {
		await nextTick()
		attachModal()
		measureModal()
	} else if (!newFile) {
		detachModal()
	}
})

onMounted(() => {
	resizeObserver = new ResizeObserver(debounce(() => {
		onViewerResize()
	}, 100))

	// Covers a viewer that is already showing a file on mount, e.g. a deep link.
	attachModal()

	document.addEventListener('fullscreenchange', onFullscreenChange)

	// React to the Files app sidebar to resize the viewer accordingly
	subscribe('files:sidebar:opened', onAppSidebarOpen)
	subscribe('files:sidebar:closed', onAppSidebarClose)

	// Advance the viewer when the shown file is deleted (from the menu or elsewhere)
	subscribe('files:node:deleted', onNodeDeleted)
	subscribe('files:node:updated', onNodeUpdated)
	subscribe('files:node:moved', onNodeMoved)
})

onUnmounted(() => {
	// The title is borrowed, and close() is not the only way to stop showing
	// a file: the app hosting the viewer can be torn down while it is open
	restoreTitle()
	detachModal()
	document.removeEventListener('fullscreenchange', onFullscreenChange)
	unsubscribe('files:sidebar:opened', onAppSidebarOpen)
	unsubscribe('files:sidebar:closed', onAppSidebarClose)
	unsubscribe('files:node:deleted', onNodeDeleted)
	unsubscribe('files:node:updated', onNodeUpdated)
	unsubscribe('files:node:moved', onNodeMoved)
	document.body.classList.remove(SIDEBAR_FULLSCREEN_CLASS)
})

defineExpose<ViewerAPI>({
	open,
	openFolder,
	compare,
	goTo,
	close,
	setEditing,
})
</script>

<style scoped lang="scss">
.viewer__modal {
	// The backdrop is dark whatever theme the server runs, so what the
	// viewer itself puts on it has to come from the dark palette too.
	// Without this the header inherits the light theme's #222 and lands at
	// 1.3:1 against black, which is a title nobody can read. Only the
	// viewer's own parts: a handler's content keeps the theme's colours, or
	// a document shown by Text turns dark under a light theme. A handler
	// that asked for a light backdrop or for the user's theme keeps them
	// everywhere.
	&:not(.modal-mask--light, .viewer__modal--default) {
		:deep(.modal-header),
		:deep(.prev),
		:deep(.next),
		:deep(.modal-container__close),
		.viewer__loading,
		.viewer__error,
		.viewer__settings {
			--color-main-text: #ffffff;
			--color-text-maxcontrast: #d8d8d8;
			--color-main-background: #171717;

			color: var(--color-main-text);
		}
	}

	// Over NcModal's translucent black or white backdrop
	&--default {
		background-color: var(--color-main-background) !important;
	}

	// NcModal gives its arrows 300px at the least, which on a phone held
	// sideways is the whole height: they lay over the player's controls and
	// took the taps meant for them. A third of the screen stays clear of both ends
	:deep(.prev),
	:deep(.next) {
		min-height: 0;
	}

	:deep(.modal-container__content) {
		display: flex;
		justify-content: center;
		align-items: center;
	}

	:deep(.modal-container) {
		// A little air under the header, so the picture is not touching the
		// bar above it. The band below is left as it was: the one above now
		// holds the header and this gap, which is what stops the picture
		// reading as pushed up against the top of the window.
		top: calc(var(--header-height) + var(--body-container-margin)) !important;
		bottom: var(--header-height) !important;
		height: auto !important;
		background-color: transparent !important;
		box-shadow: none !important;
	}
}

.viewer__loading.viewer__loading-leave-active {
	// Over the file now shown, rather than next to it
	position: absolute;
	transition: opacity var(--animation-slow, 300ms);
}

.viewer__loading-leave-to {
	opacity: 0;
}

.viewer__loading--placeholder {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;

	// Over the blurred picture rather than under it
	.loading-icon,
	.viewer__loading-hint {
		position: absolute;
	}

	.viewer__loading-hint {
		inset-block-start: calc(50% + 24px);
	}
}

.viewer__placeholder {
	display: block;

	canvas {
		display: block;
		width: 100%;
		height: 100%;
	}
}

.viewer__loading-hint {
	display: block;
	margin-top: calc(2 * var(--default-grid-baseline));
	text-align: center;
	color: var(--color-text-maxcontrast);
}

// Bottom left, where an app keeps its settings in its navigation. Over
// NcButton's own position by specificity, as its stylesheet may come after
// this one in the app bundling the library.
.viewer__rotated {
	position: absolute;
	inset-block-start: calc(2 * var(--default-grid-baseline));
	inset-inline-end: calc(2 * var(--default-grid-baseline));
	z-index: 10001;
	display: flex;
	padding: var(--default-grid-baseline);
	border-radius: 50%;
	background-color: var(--color-success);
	color: var(--color-success-text);
}

// For screen readers only: the check says it on screen
.viewer__rotated-label {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}

.viewer__rotated-enter-active,
.viewer__rotated-leave-active {
	transition: opacity var(--animation-slow);
}

.viewer__rotated-enter-from,
.viewer__rotated-leave-to {
	opacity: 0;
}

.button-vue.viewer__settings {
	position: fixed;
	inset-block-end: calc(2 * var(--default-grid-baseline));
	inset-inline-start: calc(2 * var(--default-grid-baseline));
	z-index: 10001;
}

.viewer__comparison {
	display: flex;
	flex-direction: row;
	justify-content: center;
	align-items: center;
	width: 100%;
	height: 100%;
}

</style>

<!-- Unscoped: when the sidebar is shown next to the viewer, pin it and hide the
     app header so it fills the full height (as the pre-7.0.0 viewer did). -->
<style lang="scss">
body.viewer--sidebar-fullscreen {
	#app-sidebar-vue {
		position: fixed;
		width: calc(var(--app-sidebar-width) + var(--body-container-margin));
	}

	.app-navigation ~ #app-content-vue:has(~ #app-sidebar-vue:not([style*="display: none"])) {
		flex-basis: calc(100% - 300px - clamp(300px, 27vw, 500px));
	}

	#app-content-vue:first-child:has(~ #app-sidebar-vue:not([style*="display: none"])),
	.app-navigation--close ~ #app-content-vue:has(~ #app-sidebar-vue:not([style*="display: none"])),
	.app-navigation--closed ~ #app-content-vue:has(~ #app-sidebar-vue:not([style*="display: none"])) {
		flex-basis: calc(100% - clamp(300px, 27vw, 500px));
	}

	#header {
		visibility: hidden;
	}
}
</style>
