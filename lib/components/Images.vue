<!--
  - SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

<template>
	<ImageDifferences
		v-if="showsDifferences"
		:files="files"
		:maxWidth="maxWidth"
		:maxHeight="maxHeight"
		:shown="shown"
		@loaded="emit('loaded')"
		@errored="(error) => emit('errored', error)"
		@update:canSwipe="(canSwipe) => emit('update:canSwipe', canSwipe)" />
	<div v-else class="image_container">
		<template v-if="data !== null">
			<img
				v-if="!livePhotoCanBePlayed"
				ref="image"
				:alt="alt"
				:class="{
					dragging,
					loaded,
					zoomed: zoomRatio > 1,
				}"
				:src="data"
				:style="imgStyle"
				@error.capture.prevent.stop="onFail"
				@load="onDoneLoading"
				@wheel.stop.prevent="updateZoom"
				@dblclick.prevent="onDblclick"
				@pointerdown.prevent="pointerDown"
				@pointerup.prevent="pointerUp"
				@pointercancel.prevent="pointerCancel"
				@pointermove.prevent="pointerMove">

			<template v-if="livePhoto">
				<video
					v-show="livePhotoCanBePlayed"
					ref="video"
					:class="{
						dragging,
						loaded,
						zoomed: zoomRatio > 1,
					}"
					:style="imgStyle"
					:playsinline="true"
					muted
					:poster="data ?? undefined"
					:src="livePhotoSrc ?? undefined"
					preload="metadata"
					@canplaythrough="doneLoadingLivePhoto"
					@loadedmetadata="updateImageSize"
					@wheel.stop.prevent="updateZoom"
					@error.capture.prevent.stop.once="onFail"
					@dblclick.prevent="onDblclick"
					@pointerdown.prevent="pointerDown"
					@pointerup.prevent="pointerUp"
					@pointercancel.prevent="pointerCancel"
					@pointermove.prevent="pointerMove"
					@ended="stopLivePhoto" />
				<button
					v-if="width !== 0"
					class="live-photo_play_button"
					:style="{ left: `calc(50% - ${width / 2}px)` }"
					:disabled="!livePhotoCanBePlayed"
					:aria-label="t('Play the live photo')"
					@click="playLivePhoto"
					@pointerenter="playLivePhoto"
					@focus="playLivePhoto"
					@pointerleave="stopLivePhoto"
					@blur="stopLivePhoto">
					<PlayCircleOutline v-if="livePhotoCanBePlayed" />
					<NcLoadingIcon v-else />
					<!-- TRANSLATORS Label of the button used at the top left corner of live photos to play them -->
					{{ t('LIVE') }}
				</button>
			</template>
		</template>
		<ImageZoomBar
			v-if="offersZoomControls && data !== null && loaded"
			class="image_zoom_bar"
			:zoomRatio="zoomRatio"
			:zoomLimit="zoomLimit"
			@zoomIn="zoomStep(true)"
			@zoomOut="zoomStep(false)"
			@reset="resetZoom" />
	</div>
</template>

<script setup lang="ts">
import type { ViewerEmits, ViewerProps } from '../viewer.ts'

import axios from '@nextcloud/axios'
import { useHotKey } from '@nextcloud/vue/composables/useHotKey'
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import PlayCircleOutline from 'vue-material-design-icons/PlayCircleOutline.vue'
import ImageDifferences from './ImageDifferences.vue'
import ImageZoomBar from './ImageZoomBar.vue'
import { useViewerProps } from '../composables/useViewerProps.ts'
import { logger } from '../services/logger.ts'
import { preloadImage, preloadImageSize, preloadMedia, preloadPreview } from '../services/mediaPreloader.ts'
import { canDownload } from '../utils/canDownload.ts'
import { t } from '../utils/l10n.ts'
import { findLivePhotoPeerFromFileId } from '../utils/livePhotoUtils.ts'
import { photoSize } from '../utils/photoMetadata.ts'
import { getLargestPreview, getPreviewIfAny, originalForZoom } from '../utils/previewUtils.ts'

defineOptions({
	name: 'ViewerImages',
})

const props = withDefaults(defineProps<ViewerProps>(), {
	editing: false,
})

const emit = defineEmits<ViewerEmits>()

// The viewer asks for the differences between two images in one element,
// and remounts it to switch back
const showsDifferences = props.comparison === 'differences'

// Use the viewer props composable
const { filename, src } = useViewerProps(props)

// Refs
const image = ref<HTMLImageElement>()
const video = ref<HTMLVideoElement>()

// Reactive state
const dragging = ref(false)
const dragX = ref(0)
const dragY = ref(0)
const pinchDistance = ref(0)
const pinchStartZoomRatio = ref(1)
const pointerCache = ref<Array<{ pointerId: number, x: number, y: number }>>([])
const shiftX = ref(0)
const shiftY = ref(0)
const zooming = ref(false)
const zoomRatio = ref(1)

const data = ref<string | null>(null)
const fallback = ref(false)
const livePhotoCanBePlayed = ref(false)
const loaded = ref(false)

const height = ref(0)
const width = ref(0)

/**
 * How far in a picture zooms, at the least: as far as it always did,
 * whatever its resolution.
 */
const MIN_ZOOM_LIMIT = 5
/**
 * How many screen pixels one pixel of the picture may grow to. Past its
 * native resolution there is nothing more to see, but text and line art
 * are still easier to read a few times bigger.
 */
const PIXEL_ZOOM_LIMIT = 4
/**
 * How much one press of a zoom button or key zooms by: further than a notch
 * of the wheel, as a press is a deliberate step and not a continuous move
 */
const ZOOM_STEP = 1.5

// Whether what is shown is the server's preview, which a sharper one can
// replace, rather than the file itself or a preview an app chose
const shownFromPreview = ref(false)
// The intrinsic width of the most detailed version of the picture shown,
// from the start when the Photos app recorded the picture's own: the zoom
// can then go that far before the sharper preview has been fetched
const nativeWidth = ref(photoSize(props.file)?.width ?? 0)
// The sharper preview fetched for zooming in, once it is on screen
let detailSource: string | null = null
let detailRequested = false
let detailController: AbortController | null = null

/**
 * The furthest the picture zooms: a few screen pixels for each of its own,
 * once its resolution is known, and never less than it always could.
 */
const zoomLimit = computed(() => width.value > 0
	? Math.max(MIN_ZOOM_LIMIT, PIXEL_ZOOM_LIMIT * nativeWidth.value / width.value)
	: MIN_ZOOM_LIMIT)

// Computed properties
const mime = computed(() => props.file.mime)

const hasPreview = computed(() => props.file.attributes?.hasPreview ?? false)
const previewUrl = computed(() => props.file.attributes?.previewUrl)
const metadataFilesLivePhoto = computed(() => props.file.attributes?.['metadata-files-live-photo'])
// Asked for the space it will be shown in, rather than for the whole display
const previewPath = computed(() => getPreviewIfAny(props.file, { width: props.maxWidth, height: props.maxHeight }))

/**
 * Quarter turns anticlockwise the viewer is showing.
 *
 * Read through Number because a handler is mounted as a custom element,
 * where a prop can arrive as the string it was written as: "0" is truthy,
 * and a picture that was never turned would be given a transform.
 */
const turns = computed(() => Number(props.turns ?? 0) % 4)

/** Whether that turn puts the picture on its side */
const quarterTurned = computed(() => turns.value % 2 === 1)

/**
 * The element's extent on screen, which is its own the right way up and
 * its other one when it has been turned a quarter. Zoom and pan are
 * measured against what the user sees, not against the element's box.
 */
const screenWidth = computed(() => quarterTurned.value ? height.value : width.value)
const screenHeight = computed(() => quarterTurned.value ? width.value : height.value)

const zoomHeight = computed(() => Math.round(height.value * zoomRatio.value))
const zoomWidth = computed(() => Math.round(width.value * zoomRatio.value))
const alt = computed(() => props.file.displayname)

const imgStyle = computed(() => {
	// Anticlockwise, about the element's centre, so the picture stays put
	const transform = turns.value === 0 ? undefined : `rotate(${-90 * turns.value}deg)`
	// A quarter turn draws the picture across the box it is laid out in:
	// these margins give the box the size it is drawn at, or a tall picture
	// turned overflowed the viewer and scrolled it
	const inline = quarterTurned.value ? (zoomHeight.value - zoomWidth.value) / 2 : 0
	const block = quarterTurned.value ? (zoomWidth.value - zoomHeight.value) / 2 : 0
	// Panned while zoomed in
	const shift = zoomRatio.value === 1 ? { x: 0, y: 0 } : { x: shiftX.value * 2, y: shiftY.value * 2 }
	return {
		marginTop: Math.round(shift.y + block) + 'px',
		marginBottom: Math.round(block) + 'px',
		marginLeft: Math.round(shift.x + inline) + 'px',
		marginRight: Math.round(inline) + 'px',
		height: zoomHeight.value + 'px',
		width: zoomWidth.value + 'px',
		transform,
	}
})

const livePhoto = computed(() => {
	if (metadataFilesLivePhoto.value === undefined) {
		return undefined
	}
	return findLivePhotoPeerFromFileId(metadataFilesLivePhoto.value, props.files)
})

// Encoded, as it goes straight into the video element's `src`
const livePhotoSrc = computed(() => livePhoto.value?.encodedSource ?? null)

/**
 * What is fetching the current file, so it can be dropped when the viewer
 * moves on. Paging quickly through a folder otherwise leaves a trail of
 * requests for files nobody is looking at any more.
 */
let inFlight: { controller: AbortController, source: string } | null = null

/**
 * The object URL this component made, if it made one.
 *
 * An object URL holds its blob until it is revoked, so paging through a
 * folder of E2EE files or of previews fetched by hand would otherwise keep
 * every one of them in memory for as long as the viewer is open. Only URLs
 * made here are released: `localSource` belongs to whoever passed it.
 */
let ownedUrl: string | null = null

/**
 * Show a blob this component fetched, releasing the one it showed before.
 *
 * @param url an object URL made here
 */
function showOwnedUrl(url: string): void {
	if (ownedUrl !== null) {
		URL.revokeObjectURL(ownedUrl)
	}
	ownedUrl = url
	data.value = url
}

// Load data when component mounts or file changes. Keyed on the source, as
// two files can be shown under one name and it is the source that says
// which bytes to fetch.
watch(() => props.file.source, () => {
	if (showsDifferences) {
		return
	}
	forgetDetail()
	load()
})
watch(data, (source) => {
	// The same picture, sharper: it is already on screen and loaded
	if (source !== null && source === detailSource) {
		return
	}
	loaded.value = false
	catchUpIfLoaded()
})
// Prefer a client-side source (e.g. a freshly edited image) over any fetch.
watch(() => props.localSource, (source) => {
	if (source) {
		data.value = source
	}
})
if (!showsDifferences) {
	load()
}

/**
 * Load the image, and report a load that cannot even be attempted.
 *
 * `loadData` reads the file over the network for an svg or an E2EE file,
 * and a request that rejects there reached nobody: the element was left
 * with nothing to show, and the viewer waited on its spinner for a
 * `loaded` event that could never come.
 */
function load() {
	loadData().catch((error) => {
		logger.error(`Loading of file ${filename.value} failed`, { error })
		emit('errored', new Error(t('Failed to load image.')))
	})
}

/**
 * Load the image data to be displayed
 */
async function loadData() {
	// Only a different file supersedes what is loading: reloading the same
	// one (a retry, a resize) must not cancel the request already serving it
	if (inFlight !== null && inFlight.source !== props.file.source) {
		inFlight.controller.abort()
	}
	const controller = new AbortController()
	inFlight = { controller, source: props.file.source }
	const { signal } = controller
	shownFromPreview.value = false
	// A client-side source (e.g. a just-edited image) is shown as-is, no fetch.
	if (props.localSource) {
		data.value = props.localSource
		return
	}

	// Avoid svg xss attack vector. Above the fallback below on purpose: an
	// svg is only ever shown through the sanitizer, never as raw bytes.
	if (mime.value === 'image/svg+xml') {
		data.value = await getBase64FromImage(signal)
		return
	}

	// A failed load means the URL the browser was given is not one it can
	// use: an E2EE file, or a preview the server cannot produce. Fetch the
	// bytes by hand and show those instead.
	if (fallback.value) {
		// Which retry depends on what the share allows. A file that may be
		// downloaded is fetched whole, which is what an E2EE file needs. One
		// that may not is refused at the source too, so its preview is the
		// only thing left to ask for, and only with a header an element
		// cannot set on its own request.
		const allowed = canDownload(props.file)
		showOwnedUrl(allowed
			? await preloadMedia(props.file, signal)
			: await preloadPreview(previewPath.value, signal))
		shownFromPreview.value = !allowed && hasPreview.value && !previewUrl.value
		return
	}

	// Load the raw gif instead of the static preview
	if (mime.value === 'image/gif') {
		data.value = src.value
		return
	}

	// If there is no preview and we have a direct source, load it instead
	if (props.file.source && !hasPreview.value && !previewUrl.value) {
		data.value = src.value
		return
	}

	data.value = previewPath.value
	// The file itself when the server caps its previews below the screen:
	// nothing sharper to fetch for the zoom then
	shownFromPreview.value = hasPreview.value && !previewUrl.value && previewPath.value !== src.value
}

/**
 * Report an image that finished loading before its load handler existed.
 *
 * A source the browser already has — the same preview at a new size, a
 * file being reopened — can complete between the src being set and Vue
 * binding `@load`, and that event is then never heard. The viewer is
 * waiting on it to stop showing its spinner, so it would wait forever.
 */
async function catchUpIfLoaded() {
	await nextTick()
	const element = image.value
	if (element?.complete && element.naturalWidth > 0 && !loaded.value) {
		onDoneLoading()
	}
}

/**
 * The image/video has finished loading
 */
function onDoneLoading() {
	loaded.value = true
	nativeWidth.value = Math.max(nativeWidth.value, image.value?.naturalWidth ?? 0)
	// The same picture, sharper, in the box it already fills: refitted from
	// its own size, rounding could move it by a pixel under the user's zoom
	if (data.value !== null && data.value === detailSource) {
		return
	}
	updateImageSize()
}

/**
 * Fetch the most detailed preview of the picture, the first time it is
 * zoomed into, and show it once it has arrived.
 *
 * The preview shown first is sized to the screen, so zooming into it only
 * ever enlarges its pixels. Fetched on the first zoom rather than with the
 * picture: rendering a large preview is work for the server, and most
 * pictures are looked at without zooming at all.
 */
async function fetchDetail() {
	if (detailRequested || !shownFromPreview.value) {
		return
	}
	const url = getLargestPreview(props.file)
	if (url === undefined) {
		return
	}
	detailRequested = true
	const controller = new AbortController()
	detailController = controller
	const { signal } = controller
	// An object URL made here and not shown holds its blob until revoked
	let unshown: string | null = null
	try {
		// A share that forbids downloading answers a preview only to the
		// header the viewer sends, which an element cannot set itself
		let source = canDownload(props.file) ? url : await preloadPreview(url, signal)
		unshown = source === url ? null : source
		const detail = await preloadImageSize(source, signal)
		if (signal.aborted) {
			return
		}
		let detailWidth = detail.width
		// A strip the server capped: the file itself is the only way to read it
		const original = originalForZoom(props.file, detail)
		if (original !== undefined) {
			try {
				detailWidth = await preloadImage(original, signal)
				source = original
			} catch (error) {
				if (signal.aborted) {
					return
				}
				logger.debug(`Could not fetch ${filename.value} to zoom into, keeping its preview`, { error })
			}
		}
		// The server never renders past the original, so this is as much
		// as there is: the zoom may go that far even when it shows nothing new
		nativeWidth.value = Math.max(nativeWidth.value, detailWidth)
		if (detailWidth <= (image.value?.naturalWidth ?? 0)) {
			return
		}
		detailSource = source
		if (unshown === null) {
			data.value = source
		} else {
			showOwnedUrl(source)
			unshown = null
		}
	} catch (error) {
		if (!signal.aborted) {
			logger.debug(`Could not fetch a sharper preview of ${filename.value}`, { error })
		}
	} finally {
		if (unshown !== null) {
			URL.revokeObjectURL(unshown)
		}
	}
}

/**
 * Drop the sharper preview of the file shown before, and start again from
 * what is known of the new one.
 */
function forgetDetail() {
	detailController?.abort()
	detailController = null
	detailSource = null
	detailRequested = false
	nativeWidth.value = photoSize(props.file)?.width ?? 0
}

// The viewer hears 'loaded' as a DOM event on the custom element, and an
// event dispatched from inside the img's own load handler can land while
// Vue is still patching that element — the listener is attached, but not
// yet when the event goes out, and the viewer waits for a load that has
// already happened. Announcing it after the patch instead.
watch(loaded, (isLoaded) => {
	if (isLoaded) {
		emit('loaded')
	}
}, { flush: 'post' })

/**
 * Fit the media element to the available space while keeping its aspect ratio.
 * The intrinsic dimensions come from the loaded element itself — the image's
 * `naturalWidth`/`naturalHeight`, or the live-photo video's `videoWidth`/
 * `videoHeight` — which is the reliable source once `load`/`loadedmetadata`
 * has fired.
 */
function updateImageSize() {
	const mediaWidth = image.value?.naturalWidth || video.value?.videoWidth
	const mediaHeight = image.value?.naturalHeight || video.value?.videoHeight
	if (!mediaWidth || !mediaHeight) {
		return
	}

	// A turned picture is fitted by the box it occupies on screen, which
	// is its own with the sides swapped. Fitting the element's own box
	// instead would leave a landscape photo taller than the frame the
	// moment it went on its side, and it would spill over the chrome.
	const boxWidth = quarterTurned.value ? mediaHeight : mediaWidth
	const boxHeight = quarterTurned.value ? mediaWidth : mediaHeight
	const ratio = Math.min(props.maxHeight / boxHeight, props.maxWidth / boxWidth)
	width.value = Math.floor(mediaWidth * ratio)
	height.value = Math.floor(mediaHeight * ratio)
}

// Refit on container resize (max height/width change) using the element's
// already-known intrinsic size. A new file refits through its load event.
watch([() => props.maxWidth, () => props.maxHeight], updateImageSize)

// A turn changes the box the picture has to fit, and starts it square:
// a zoom carried across a turn leaves the view somewhere nobody chose
watch(turns, () => {
	resetZoom()
	updateImageSize()
})

onUnmounted(() => {
	inFlight?.controller.abort()
	detailController?.abort()
	if (ownedUrl !== null) {
		URL.revokeObjectURL(ownedUrl)
		ownedUrl = null
	}
})

/**
 * @param signal aborts the request when the viewer moves to another file
 * @return base64 string of the image
 */
async function getBase64FromImage(signal?: AbortSignal): Promise<string> {
	const file = await axios.get(src.value, { signal })
	// Loaded here rather than with the component: the sanitizer is for svg
	// alone, and an svg is a small share of the images anyone opens.
	const { default: DOMPurify } = await import('dompurify')
	const sanitized = DOMPurify.sanitize(file.data)
	return `data:${mime.value};base64,${btoa(unescape(encodeURIComponent(sanitized)))}`
}

/**
 * @param newShiftX - The desired horizontal shift in pixels (clamped to the zoomed bounds)
 * @param newShiftY - The desired vertical shift in pixels (clamped to the zoomed bounds)
 * @param newZoomRatio - The zoom ratio used to compute the maximum allowed shift
 */
function updateShift(newShiftX: number, newShiftY: number, newZoomRatio: number) {
	const maxShiftX = screenWidth.value * newZoomRatio - screenWidth.value
	const maxShiftY = screenHeight.value * newZoomRatio - screenHeight.value
	shiftX.value = Math.min(Math.max(newShiftX, -maxShiftX / 2), maxShiftX / 2)
	shiftY.value = Math.min(Math.max(newShiftY, -maxShiftY / 2), maxShiftY / 2)
}

/**
 * @param stableX - The horizontal viewport coordinate to keep stable while zooming
 * @param stableY - The vertical viewport coordinate to keep stable while zooming
 * @param newZoomRatio - The new zoom ratio to apply
 */
function updateZoomAndShift(stableX: number, stableY: number, newZoomRatio: number) {
	// scrolling position relative to the image
	const element = image.value ?? video.value
	if (!element) {
		return
	}

	// Against the extent on screen: the rect a turned element reports is
	// its turned one, so measuring the anchor off the element's own box
	// would put the point the zoom pivots on in the wrong place
	const scrollX = stableX - element.getBoundingClientRect().x - (screenWidth.value * zoomRatio.value / 2)
	const scrollY = stableY - element.getBoundingClientRect().y - (screenHeight.value * zoomRatio.value / 2)
	const scrollPercX = scrollX / (screenWidth.value * zoomRatio.value)
	const scrollPercY = scrollY / (screenHeight.value * zoomRatio.value)

	// calc how much the img grow from its current size and adjust the margin accordingly
	const growX = screenWidth.value * newZoomRatio - screenWidth.value * zoomRatio.value
	const growY = screenHeight.value * newZoomRatio - screenHeight.value * zoomRatio.value

	// compensate for existing margins
	const newShiftX = shiftX.value - scrollPercX * growX
	const newShiftY = shiftY.value - scrollPercY * growY
	updateShift(newShiftX, newShiftY, newZoomRatio)
	zoomRatio.value = newZoomRatio
	if (newZoomRatio > 1) {
		fetchDetail()
	}
}

/**
 * How far apart the two cached pointers are, which is what a pinch is
 * measured against. Zero unless there are two of them.
 */
function distanceBetweenTouches(): number {
	const t0 = pointerCache.value[0]
	const t1 = pointerCache.value[1]
	if (!t0 || !t1) {
		return 0
	}
	const diffX = t1.x - t0.x
	const diffY = t1.y - t0.y
	return Math.sqrt(diffX * diffX + diffY * diffY)
}

/**
 * @param event - The wheel event driving the zoom in/out
 */
function updateZoom(event: WheelEvent) {
	const isZoomIn = event.deltaY < 0
	const newZoomRatio = isZoomIn
		? Math.min(zoomRatio.value * 1.1, zoomLimit.value)
		: Math.max(zoomRatio.value / 1.1, 1) // prevent too small zoom

	// do not continue, img is back to its original state
	if (newZoomRatio === 1) {
		return resetZoom()
	}

	emit('update:canSwipe', false)
	updateZoomAndShift(event.clientX, event.clientY, newZoomRatio)
}

/**
 * Zoom one step in or out, around the middle of what is on screen of the
 * picture: the buttons and keys have no pointer to zoom towards.
 *
 * @param zoomIn - Whether to zoom in rather than out
 */
function zoomStep(zoomIn: boolean) {
	const element = image.value ?? video.value
	if (!element) {
		return
	}
	const newZoomRatio = zoomIn
		? Math.min(zoomRatio.value * ZOOM_STEP, zoomLimit.value)
		: zoomRatio.value / ZOOM_STEP
	if (newZoomRatio <= 1) {
		return resetZoom()
	}

	emit('update:canSwipe', false)
	// A zoomed picture runs past the screen: its middle may be off it
	const rect = element.getBoundingClientRect()
	const x = (Math.max(rect.left, 0) + Math.min(rect.right, window.innerWidth)) / 2
	const y = (Math.max(rect.top, 0) + Math.min(rect.bottom, window.innerHeight)) / 2
	updateZoomAndShift(x, y, newZoomRatio)
}

// Not on a picture shown inline as the preview of a link, nor on one of two
// compared: small or side by side, the controls would cover them
const offersZoomControls = computed(() => !props.embedded && !props.comparison)

/**
 * Whether the zoom keys are for this picture: the one on screen, and not
 * while it is edited
 */
const zoomKeysActive = () => offersZoomControls.value && props.shown && !props.editing && loaded.value

// + is a shifted key on many layouts, = the same key unshifted
useHotKey(['+', '='], (event) => {
	if (zoomKeysActive()) {
		event.preventDefault()
		zoomStep(true)
	}
}, { allowInModal: true })
useHotKey('-', (event) => {
	if (zoomKeysActive()) {
		event.preventDefault()
		zoomStep(false)
	}
}, { allowInModal: true })
useHotKey('0', (event) => {
	if (zoomKeysActive()) {
		event.preventDefault()
		resetZoom()
	}
}, { allowInModal: true })

/**
 * Reset zoom to original state
 */
function resetZoom() {
	emit('update:canSwipe', true)
	zoomRatio.value = 1
	shiftX.value = 0
	shiftY.value = 0
}

/**
 * Used for pinch zoom and drag
 *
 * @param event The pointer down event
 */
function pointerDown(event: PointerEvent) {
	// New pointer - mouse down or additional touch --> store client coordinates in the pointer cache
	pointerCache.value.push({ pointerId: event.pointerId, x: event.clientX, y: event.clientY })

	// Single touch or mouse down --> start dragging
	if (pointerCache.value.length === 1) {
		dragX.value = event.clientX
		dragY.value = event.clientY
		dragging.value = true
	}

	// Two touches --> start (pinch) zooming
	if (pointerCache.value.length === 2) {
		// Calculate base (reference) distance between touches
		pinchDistance.value = distanceBetweenTouches()
		pinchStartZoomRatio.value = zoomRatio.value
		zooming.value = true
		emit('update:canSwipe', false)
	}
}

/**
 * Used for pinch zoom and drag
 *
 * @param event The pointer up event
 */
function pointerUp(event: PointerEvent) {
	// A pointer the cache never had, one that went down beside the image
	// say, is not the end of anything: its index of -1 was read by splice
	// as the last entry, dropping a finger that is still on the screen and
	// ending the gesture it was part of.
	const index = pointerCache.value.findIndex((cachedEv) => cachedEv.pointerId === event.pointerId)
	if (index === -1) {
		return
	}

	pointerCache.value.splice(index, 1)
	dragging.value = false
	zooming.value = false
}

/**
 * A pointer the browser has taken back, because it turned the gesture into
 * one of its own: a page scroll, or the swipe that pages to the next file.
 *
 * The `up` that would normally end it never comes, so without this the
 * finger stays in the cache and the image is left mid-drag, mid-pinch, or
 * refusing to swipe.
 *
 * @param event The pointer cancel event
 */
function pointerCancel(event: PointerEvent) {
	pointerUp(event)
	if (pointerCache.value.length === 0 && zoomRatio.value === 1) {
		emit('update:canSwipe', true)
	}
}

/**
 * Used for pinch zoom and drag
 *
 * @param event The pointer move event
 */
function pointerMove(event: PointerEvent) {
	if (pointerCache.value.length > 0) {
		// Update pointer position in the pointer cache
		const index = pointerCache.value.findIndex((cachedEv) => cachedEv.pointerId === event.pointerId)
		const cached = index >= 0 ? pointerCache.value[index] : undefined
		if (cached) {
			cached.x = event.clientX
			cached.y = event.clientY
		}
	}

	// Single touch or mouse down --> dragging
	if (pointerCache.value.length === 1 && dragging.value && !zooming.value && zoomRatio.value > 1) {
		const { clientX, clientY } = event
		const newShiftX = shiftX.value + (clientX - dragX.value)
		const newShiftY = shiftY.value + (clientY - dragY.value)

		updateShift(newShiftX, newShiftY, zoomRatio.value)

		dragX.value = clientX
		dragY.value = clientY
	}

	// Two touches --> (pinch) zooming
	if (pointerCache.value.length === 2 && zooming.value) {
		// Calculate current distance between touches
		const newDistance = distanceBetweenTouches()

		// Calculate new zoom ratio, between the fitted picture and the zoom limit
		const newZoomRatio = Math.min(Math.max(pinchStartZoomRatio.value * (newDistance / pinchDistance.value), 1), zoomLimit.value)

		// Calculate "stable" point - in the middle between touches
		const t0 = pointerCache.value[0]
		const t1 = pointerCache.value[1]
		if (!t0 || !t1) {
			return
		}
		const stableX = (t0.x + t1.x) / 2
		const stableY = (t0.y + t1.y) / 2

		updateZoomAndShift(stableX, stableY, newZoomRatio)
	}
}

/**
 * Start zooming in or reset zoom on double click
 */
function onDblclick() {
	if (zoomRatio.value > 1) {
		resetZoom()
	} else {
		zoomRatio.value = 1.3
		fetchDetail()
	}
}

/**
 * What to tell the user once the image could not be fetched by hand either.
 *
 * A share that forbids downloading leaves only its preview to show, so
 * when that fails too the reason is worth saying rather than a bare failure.
 */
function failureMessage(): string {
	return canDownload(props.file)
		? t('Failed to load image.')
		: t('No preview available, download is disabled.')
}

/**
 * The element could not load what it was given: fetch the file by hand
 * once, and report the failure if that does not work either.
 */
async function onFail() {
	if (fallback.value) {
		logger.error(`Loading of file ${filename.value} failed even after fallback`)
		emit('errored', new Error(failureMessage()))
		return
	}

	// Try to load E2EE file as a fallback. Reloading is what puts the
	// fallback on screen: the element shows `data`, so handing the fetched
	// bytes to anything else leaves it on the source that just failed.
	logger.error(`Loading of file ${filename.value} failed, falling back to fetching it by hand`)
	fallback.value = true
	try {
		await loadData()
	} catch (error) {
		logger.error(`Fallback fetch of ${filename.value} failed`, { error })
		emit('errored', new Error(failureMessage()))
	}
}

/**
 * The live photo has finished loading
 */
function doneLoadingLivePhoto() {
	livePhotoCanBePlayed.value = true
	onDoneLoading()
}

/**
 * If possible, play the live photo
 */
function playLivePhoto() {
	if (!livePhotoCanBePlayed.value || !video.value) {
		return
	}
	// Hovering is not a user gesture, so a browser is entitled to refuse.
	// Nothing to do about that beyond not leaving a rejection behind.
	video.value.play().catch((error) => {
		logger.debug('The browser refused to play the live photo', { error })
	})
}

/**
 * Stop the live photo playback if any
 */
function stopLivePhoto() {
	if (!video.value) {
		return
	}
	video.value.load()
}
</script>

<style scoped lang="scss">
$checkered-size: 8px;
$checkered-color: #efefef;

.image_container {
	display: flex;
	align-items: center;
	height: 100%;
	justify-content: center;
}

img, video {
	align-self: center;
	justify-self: center;
	// black while loading
	background-color: #000;
	// disable animations during zooming/resize
	transition: none !important;
	touch-action: none;
	// show checkered bg on hover if not currently zooming (but ok if zoomed)
	&:hover {
		background-image: linear-gradient(45deg, #{$checkered-color} 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, #{$checkered-color} 75%),
			linear-gradient(45deg, transparent 75%, #{$checkered-color} 75%),
			linear-gradient(45deg, #{$checkered-color} 25%, #fff 25%);
		background-size: #{2 * $checkered-size} #{2 * $checkered-size};
		background-position: 0 0, 0 0, -#{$checkered-size} -#{$checkered-size}, $checkered-size $checkered-size;
	}
	&.loaded {
		// white once done loading
		background-color: #fff;
	}
	&.zoomed {
		z-index: 10010;
		cursor: move;
	}

	&.dragging {
		transition: none !important;
		cursor: move;
	}
}

// Out of the way until the picture is pointed at, and there whenever the
// keyboard reaches it. Touch has no hover: there it always shows
.image_zoom_bar {
	z-index: 10020;
	opacity: 0;
	transition: opacity var(--animation-quick, 100ms);

	.image_container:hover &,
	&:focus-within {
		opacity: 1;
	}

	@media (hover: none) {
		opacity: 1;
	}
}

.live-photo_play_button {
	position: absolute;
	top: 0;
	// left: is set dynamically on the element itself
	margin: 16px !important;
	display: flex;
	align-items: center;
	border: none;
	gap: 4px;
	border-radius: var(--border-radius);
	padding: 4px 8px;
	background-color: var(--color-main-background-blur);
}
</style>
