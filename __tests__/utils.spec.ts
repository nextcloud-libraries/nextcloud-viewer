/*!
 * SPDX-FileCopyrightText: 2025 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import type { File as NcFile } from '@nextcloud/files'

import { getCurrentUser } from '@nextcloud/auth'
import { File } from '@nextcloud/files'
import { isPublicShare } from '@nextcloud/sharing/public'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useViewerSettings } from '../lib/composables/useViewerSettings.ts'
import {
	findLivePhotoPeerFromFileId,
	findLivePhotoPeerFromName,
	videoPosters,
} from '../lib/utils/livePhotoUtils.ts'
import { getLargestPreview, getPreviewIfAny, originalForZoom } from '../lib/utils/previewUtils.ts'
import { makeFile, makeTrashbinFile } from './factories.ts'

// generateUrl echoes the given path so we can assert on the built query string.
vi.mock('@nextcloud/router', () => ({
	generateUrl: vi.fn((url: string) => url),
}))

// Someone logged in, unless a test says otherwise
vi.mock('@nextcloud/auth', () => ({
	getCurrentUser: vi.fn(() => ({ uid: 'alice', displayName: 'Alice', isAdmin: false })),
}))

// What the server says of its previews, nothing unless a test says otherwise
const capabilities = vi.hoisted(() => ({ value: {} as object }))
vi.mock('@nextcloud/capabilities', () => ({ getCapabilities: () => capabilities.value }))

// Public share helpers used by previewUtils.
vi.mock('@nextcloud/sharing/public', () => ({
	isPublicShare: vi.fn(() => false),
	getSharingToken: vi.fn(() => 'share-token'),
}))

describe('previewUtils.getPreviewIfAny', () => {
	beforeEach(() => {
		vi.mocked(isPublicShare).mockReturnValue(false)
		vi.mocked(getCurrentUser).mockReturnValue({ uid: 'alice', displayName: 'Alice', isAdmin: false })
		// Deterministic viewport so the generated x/y params are stable.
		vi.stubGlobal('devicePixelRatio', 2)
		vi.stubGlobal('screen', { width: 1000, height: 800 })
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		capabilities.value = {}
	})

	/**
	 * Build a File with the attributes previewUtils reads.
	 *
	 * @param attributes - previewUrl / hasPreview / etag overrides
	 */
	function makeFileWithAttributes(attributes: Record<string, unknown>): NcFile {
		return new File({
			id: 99,
			source: 'https://cloud.example.com/remote.php/dav/files/admin/photo.jpg',
			root: '/files/admin',
			mime: 'image/jpeg',
			owner: 'admin',
			mtime: new Date('2024-01-01T00:00:00Z'),
			size: 1024,
			attributes,
		})
	}

	// As the Files app does for its list: the app's preview at the size shown
	it('asks the preview an app chose at the size it is shown in', () => {
		const file = makeFileWithAttributes({ previewUrl: '/direct/preview.png', hasPreview: true })
		expect(getPreviewIfAny(file)).toBe('/direct/preview.png?x=2000&y=1600&a=1')
	})

	// Sized for its list, 32 pixels: stretched over the screen, and cropped square
	it('asks the trash bin\'s preview of a deleted file at the size it is shown in', () => {
		expect(getPreviewIfAny(makeTrashbinFile(52), { width: 600, height: 400 }))
			.toBe('/index.php/apps/files_trashbin/preview?fileId=52&x=1280&y=1024&a=1')
	})

	it('keeps the address of a preview an app chose on another host', () => {
		const file = makeFileWithAttributes({ previewUrl: 'https://cdn.example.com/preview.png?token=1' })
		expect(getPreviewIfAny(file)).toBe('https://cdn.example.com/preview.png?token=1&x=2000&y=1600&a=1')
	})

	it('builds a /core/preview URL when the file has a preview (private share)', () => {
		const file = makeFileWithAttributes({ hasPreview: true })
		const url = getPreviewIfAny(file)
		expect(url).toContain('/core/preview?')
		expect(url).toContain('fileId=99')
		expect(url).toContain('x=2000')
		expect(url).toContain('y=1600')
		expect(url).toContain('a=true')
	})

	// The server renders and caches one preview per size asked for, so a
	// picture shown in a corner of a HiDPI display must not have it render
	// the whole screen's worth of pixels
	it('asks for the space the preview has to fill', () => {
		const file = makeFileWithAttributes({ hasPreview: true })
		const url = getPreviewIfAny(file, { width: 400, height: 300 })
		// 400 and 300 CSS pixels at a ratio of 2, each rounded up to the
		// next shared size
		expect(url).toContain('x=1024')
		expect(url).toContain('y=768')
	})

	it('never asks for more than the display can show', () => {
		const file = makeFileWithAttributes({ hasPreview: true })
		const url = getPreviewIfAny(file, { width: 4000, height: 4000 })
		expect(url).toContain('x=2000')
		expect(url).toContain('y=1600')
	})

	it('rounds up to a shared size, so a resize reuses what the server has', () => {
		const file = makeFileWithAttributes({ hasPreview: true })
		const before = getPreviewIfAny(file, { width: 400, height: 300 })
		// A window a few pixels wider is the same request
		expect(getPreviewIfAny(file, { width: 405, height: 302 })).toBe(before)
	})

	it('strips &quot; entities from the etag param', () => {
		const file = makeFileWithAttributes({ hasPreview: true, etag: '&quot;abc123&quot;' })
		expect(getPreviewIfAny(file)).toContain('etag=abc123')
	})

	// A dav etag is quoted, and which of the two forms reaches the node
	// depends on who wrote it: both have to come out as the same string, or
	// the same file has two preview URLs and is fetched twice
	it('strips real quotes from the etag param too', () => {
		const file = makeFileWithAttributes({ hasPreview: true, etag: '"abc123"' })
		expect(getPreviewIfAny(file)).toContain('etag=abc123')
	})

	it('builds a public preview URL when on a public share', () => {
		vi.mocked(isPublicShare).mockReturnValue(true)
		const file = makeFileWithAttributes({ hasPreview: true })
		const url = getPreviewIfAny(file)
		expect(url).toContain('/apps/files_sharing/publicpreview/share-token')
		expect(url).toContain('file=/photo.jpg')
	})

	// A folder share looks the file up by its path inside the share, and
	// answers a 404 for the name of a file that is not at its top
	it('names a file in a subfolder of a public share by its path in the share', () => {
		vi.mocked(isPublicShare).mockReturnValue(true)
		const file = new File({
			id: 98,
			source: 'https://cloud.example.com/public.php/dav/files/share-token/holiday/beach day.jpg',
			root: '/files/share-token',
			mime: 'image/jpeg',
			owner: null,
			attributes: { hasPreview: true },
		})
		expect(getPreviewIfAny(file)).toContain('file=/holiday/beach%20day.jpg&')
	})

	// A guest of a Talk conversation, say: no Files share page, but the file
	// comes from a share, and its address carries the token
	it('asks the share a file comes from, on a page that is not a share', () => {
		vi.mocked(getCurrentUser).mockReturnValue(null)
		const file = new File({
			id: 98,
			source: 'https://cloud.example.com/public.php/dav/files/talk-token/holiday/beach.jpg',
			root: '/files/talk-token',
			mime: 'image/jpeg',
			owner: null,
			attributes: { hasPreview: true },
		})
		expect(getPreviewIfAny(file)).toContain('/apps/files_sharing/publicpreview/talk-token?file=/holiday/beach.jpg&')
	})

	// A file shared alone is the share's root, with nothing after the token
	it('asks the share of a file shared alone', () => {
		vi.mocked(getCurrentUser).mockReturnValue(null)
		const file = new File({
			id: 97,
			source: 'https://cloud.example.com/public.php/dav/files/talk-token',
			root: '/files/talk-token',
			mime: 'image/jpeg',
			owner: null,
			attributes: { hasPreview: true },
		})
		expect(getPreviewIfAny(file)).toContain('/apps/files_sharing/publicpreview/talk-token?')
	})

	// The links Talk hands a guest: a share for each file, or one folder
	// share whose files, at its top or in a subfolder, are found by path
	it.each([
		['a file shared alone, or at the top of a shared folder', 'https://cloud.example.com/index.php/s/talk-token/download/beach.jpg', 'file=/beach.jpg&'],
		['a file in a subfolder of a shared folder', 'https://cloud.example.com/index.php/s/talk-token/download/beach.jpg?path=/holiday', 'file=/holiday/beach.jpg&'],
	])('asks the share of %s, from its link', (_, source, file) => {
		vi.mocked(getCurrentUser).mockReturnValue(null)
		const node = new File({ id: 96, source, root: '/index.php/s/talk-token', mime: 'image/jpeg', owner: null, attributes: { hasPreview: true } })
		const url = getPreviewIfAny(node)
		expect(url).toContain('/apps/files_sharing/publicpreview/talk-token?')
		expect(url).toContain(file)
	})

	// The previews of /core/preview are only for someone logged in
	it('shows a guest the file itself rather than asking a preview they cannot have', () => {
		vi.mocked(getCurrentUser).mockReturnValue(null)
		const file = makeFileWithAttributes({ hasPreview: true })
		expect(getPreviewIfAny(file)).toBe(file.encodedSource)
		expect(getLargestPreview(file)).toBeUndefined()
	})

	it('falls back to the file source when there is no preview', () => {
		const file = makeFileWithAttributes({ hasPreview: false })
		expect(getPreviewIfAny(file)).toBe(file.source)
	})

	// What comes back is handed to a media element as its `src`, so a name
	// holding a `#` or a `?` has to be encoded or the URL is cut short.
	it('encodes the fallback source', () => {
		const file = makeFile({ basename: 'a#b c?.jpg', attributes: { hasPreview: false } })
		expect(getPreviewIfAny(file)).toBe(file.encodedSource)
		expect(getPreviewIfAny(file)).not.toContain('#')
	})

	// The display is 2000×1600 device pixels here
	describe('on a server capping its previews', () => {
		/**
		 * Have the server say how large its previews go.
		 *
		 * @param width - The most pixels wide
		 * @param height - The most pixels high
		 */
		function capPreviews(width: number, height: number) {
			capabilities.value = { core: { previews: { max_width: width, max_height: height } } }
		}

		it('shows the file itself when the preview would be smaller than the space', () => {
			capPreviews(512, 512)
			const file = makeFileWithAttributes({ hasPreview: true })
			expect(getPreviewIfAny(file)).toBe(file.encodedSource)
		})

		it('keeps the preview when it is large enough', () => {
			capPreviews(4096, 4096)
			expect(getPreviewIfAny(makeFileWithAttributes({ hasPreview: true }))).toContain('/core/preview?')
		})

		it('keeps the preview of a file the browser cannot show', () => {
			capPreviews(512, 512)
			const file = makeFile({ mime: 'image/heic', attributes: { hasPreview: true } })
			expect(getPreviewIfAny(file)).toContain('/core/preview?')
		})

		it('keeps the preview of a share that forbids downloading', () => {
			capPreviews(512, 512)
			const file = makeFileWithAttributes({
				hasPreview: true,
				'share-attributes': JSON.stringify([{ scope: 'permissions', key: 'download', value: false }]),
			})
			expect(getPreviewIfAny(file)).toContain('/core/preview?')
		})
	})

	describe('for a user who chose original images', () => {
		beforeEach(async () => {
			await useViewerSettings().setOriginalImages(true)
		})

		afterEach(async () => {
			await useViewerSettings().setOriginalImages(false)
		})

		it('shows the file itself', () => {
			const file = makeFileWithAttributes({ hasPreview: true })
			expect(getPreviewIfAny(file)).toBe(file.encodedSource)
		})

		it('keeps the preview of a file the browser cannot show', () => {
			const file = makeFile({ mime: 'image/heic', attributes: { hasPreview: true } })
			expect(getPreviewIfAny(file)).toContain('/core/preview?')
		})

		it('keeps the preview of a share that forbids downloading', () => {
			const file = makeFileWithAttributes({
				hasPreview: true,
				'share-attributes': JSON.stringify([{ scope: 'permissions', key: 'download', value: false }]),
			})
			expect(getPreviewIfAny(file)).toContain('/core/preview?')
		})
	})

	// The server caps it at the original and at its own preview limit, so
	// this asks for whatever most it will give, whatever the screen is
	it('asks for the largest preview past the size of the display', () => {
		const url = getLargestPreview(makeFileWithAttributes({ hasPreview: true }))
		expect(url).toContain('/core/preview?')
		expect(url).toContain('x=8192')
		expect(url).toContain('y=8192')
	})

	it('has no larger preview for a file without one, or with one an app chose', () => {
		expect(getLargestPreview(makeFileWithAttributes({ hasPreview: false }))).toBeUndefined()
		expect(getLargestPreview(makeFileWithAttributes({ previewUrl: '/direct/preview.png', hasPreview: true }))).toBeUndefined()
	})

	// The display is 2000×1600 device pixels here
	describe('read whole to zoom into', () => {
		const source = 'https://cloud.example.com/remote.php/dav/files/admin/photo.jpg'

		// The server caps the long side at 4096 by default
		it('is a picture the server previews as a strip narrower than the display', () => {
			expect(originalForZoom(makeFileWithAttributes({ hasPreview: true }), { width: 335, height: 4096 })).toBe(source)
			expect(originalForZoom(makeFileWithAttributes({ hasPreview: true }), { width: 4096, height: 410 })).toBe(source)
		})

		it('is not a picture whose largest preview is wider than the display', () => {
			expect(originalForZoom(makeFileWithAttributes({ hasPreview: true }), { width: 4096, height: 2731 })).toBeUndefined()
		})

		it('is not a picture the server previews in full', () => {
			expect(originalForZoom(makeFileWithAttributes({ hasPreview: true }), { width: 335, height: 4000 })).toBeUndefined()
		})

		it('follows the cap the server says it has', () => {
			capabilities.value = { core: { previews: { max_width: 2048, max_height: 2048 } } }
			expect(originalForZoom(makeFileWithAttributes({ hasPreview: true }), { width: 168, height: 2048 })).toBe(source)
		})

		it('is not a file of a share that forbids downloading', () => {
			const file = makeFileWithAttributes({
				hasPreview: true,
				'share-attributes': JSON.stringify([{ scope: 'permissions', key: 'download', value: false }]),
			})
			expect(originalForZoom(file, { width: 335, height: 4096 })).toBeUndefined()
		})

		it('is not a file the browser cannot show, nor one too large to fetch', () => {
			const file = (mime: string, size: number) => new File({ id: 99, source, root: '/files/admin', mime, owner: 'admin', size, attributes: { hasPreview: true } })
			expect(originalForZoom(file('image/heic', 1024), { width: 335, height: 4096 })).toBeUndefined()
			expect(originalForZoom(file('image/png', 60 * 1024 * 1024), { width: 335, height: 4096 })).toBeUndefined()
		})
	})
})

describe('livePhotoUtils.findLivePhotoPeerFromFileId', () => {
	it('finds the file whose fileid matches', () => {
		const a = makeFile({ id: 1 })
		const b = makeFile({ id: 2 })
		expect(findLivePhotoPeerFromFileId(2, [a, b])).toBe(b)
	})

	it('returns undefined when no file matches', () => {
		const a = makeFile({ id: 1 })
		expect(findLivePhotoPeerFromFileId(999, [a])).toBeUndefined()
	})
})

describe('livePhotoUtils.findLivePhotoPeerFromName', () => {
	it('pairs a video with the still image sharing its base name', () => {
		const video = makeFile({ id: 1, basename: 'IMG_1234.mov', mime: 'video/quicktime' })
		const photo = makeFile({ id: 2, basename: 'IMG_1234.jpg' })
		expect(findLivePhotoPeerFromName(video, [video, photo])).toBe(photo)
	})

	it('ignores non-image peers even with a matching name', () => {
		const video = makeFile({ id: 1, basename: 'IMG_1234.mov', mime: 'video/quicktime' })
		const other = makeFile({ id: 2, basename: 'IMG_1234.txt', mime: 'text/plain' })
		expect(findLivePhotoPeerFromName(video, [video, other])).toBeUndefined()
	})

	it('never returns the reference file itself', () => {
		const video = makeFile({ id: 1, basename: 'IMG_1234.mov', mime: 'video/quicktime' })
		expect(findLivePhotoPeerFromName(video, [video])).toBeUndefined()
	})

	it('accepts jpeg and png extensions', () => {
		const video = makeFile({ id: 1, basename: 'clip.mov', mime: 'video/quicktime' })
		const png = makeFile({ id: 2, basename: 'clip.png' })
		expect(findLivePhotoPeerFromName(video, [video, png])).toBe(png)
	})

	// The names have to match, not merely start alike: a camera fills a
	// folder with IMG_1234, IMG_1235, IMG_1239 and so on
	it('does not pair a video with the photo of another shot', () => {
		const video = makeFile({ id: 1, basename: 'IMG_1234.mov', mime: 'video/quicktime' })
		const other = makeFile({ id: 2, basename: 'IMG_1239.jpg' })
		expect(findLivePhotoPeerFromName(video, [video, other])).toBeUndefined()
	})

	it('pairs the still image back with its video', () => {
		const photo = makeFile({ id: 1, basename: 'IMG_1234.jpg' })
		const peer = makeFile({ id: 2, basename: 'IMG_1234.png' })
		expect(findLivePhotoPeerFromName(photo, [photo, peer])).toBe(peer)
	})

	// The picture of a live photo is the moving video's other half, so a
	// video must not borrow it as its poster just because the names match
	it('does not pair a video with the picture of another live photo', () => {
		const video = makeFile({ id: 1, basename: 'IMG_1234.mov', mime: 'video/quicktime' })
		const otherLivePhoto = makeFile({ id: 2, basename: 'IMG_1234.jpg', attributes: { 'metadata-files-live-photo': 99 } })
		expect(findLivePhotoPeerFromName(video, [video, otherLivePhoto])).toBeUndefined()
	})

	it('reads the whole name of a file that has no extension', () => {
		const video = makeFile({ id: 1, basename: 'clip', mime: 'video/quicktime' })
		const longer = makeFile({ id: 2, basename: 'clips.jpg' })
		const exact = makeFile({ id: 3, basename: 'clip.jpg' })
		expect(findLivePhotoPeerFromName(video, [video, longer])).toBeUndefined()
		expect(findLivePhotoPeerFromName(video, [video, exact])).toBe(exact)
	})
})

describe('livePhotoUtils.videoPosters', () => {
	const sources = (posters: Set<string>, files: NcFile[]) => files.filter((file) => posters.has(file.source)).map((file) => file.basename)

	it('is the picture named like a video next to it', () => {
		const files = [
			makeFile({ basename: 'clip.mp4', mime: 'video/mp4' }),
			makeFile({ basename: 'clip.JPG', mime: 'image/jpeg' }),
			makeFile({ basename: 'clip-2.jpg', mime: 'image/jpeg' }),
			makeFile({ basename: 'beach.jpg', mime: 'image/jpeg' }),
		]
		expect(sources(videoPosters(files), files)).toEqual(['clip.JPG'])
	})

	it('is none without a video', () => {
		const files = [makeFile({ basename: 'a.jpg', mime: 'image/jpeg' }), makeFile({ basename: 'a.png', mime: 'image/png' })]
		expect(videoPosters(files).size).toBe(0)
	})

	// The picture is the live photo, its video the part that moves
	it('is not the picture of a live photo', () => {
		const files = [
			makeFile({ basename: 'IMG_1.mov', mime: 'video/quicktime' }),
			makeFile({ basename: 'IMG_1.jpg', mime: 'image/jpeg', attributes: { 'metadata-files-live-photo': 12 } }),
		]
		expect(videoPosters(files).size).toBe(0)
	})
})
