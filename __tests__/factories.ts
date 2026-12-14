/*!
 * SPDX-FileCopyrightText: 2025 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import type { IHandler } from '../lib/index.ts'

import { File, Permission } from '@nextcloud/files'
import { scope } from '../lib/scope.ts'

let idCounter = 1

interface MakeFileOptions {
	/** Defaults to everything; pass Permission.NONE for an unreadable file */
	permissions?: number
	id?: number
	basename?: string
	mime?: string
	owner?: string
	mtime?: Date
	size?: number
	root?: string
	/** What the server calls the file, when that differs from its name */
	displayname?: string
	/** Extra dav attributes, such as what a share allows */
	attributes?: Record<string, unknown>
}

/**
 * Build a @nextcloud/files File node for tests.
 *
 * @param options - Overrides for the generated file
 */
export function makeFile(options: MakeFileOptions = {}): File {
	const id = options.id ?? idCounter++
	const basename = options.basename ?? `file-${id}.jpg`
	const owner = options.owner ?? 'admin'
	return new File({
		id,
		source: `https://cloud.example.com/remote.php/dav/files/${owner}/${basename}`,
		root: options.root ?? `/files/${owner}`,
		mime: options.mime ?? 'image/jpeg',
		owner,
		mtime: options.mtime ?? new Date('2024-01-01T00:00:00Z'),
		size: options.size ?? 1024,
		// A dav node reports whatever it was given, and a file nobody can
		// read is not what these tests are about unless they say so
		permissions: options.permissions ?? Permission.ALL,
		displayname: options.displayname,
		attributes: options.attributes,
	})
}

/**
 * A file an app made in the browser, which only has an object URL: a mail
 * turned into a PDF, a file staged for upload.
 *
 * @param displayname - Its name
 * @param mime - Its type
 * @param permissions - What the page lets the viewer do with it, read only by default
 */
export function makeBlobFile(displayname: string, mime: string, permissions: number = Permission.READ): File {
	return new File({
		source: 'blob:https://cloud.example.com/0a1b2c3d-4e5f-6789-abcd-ef0123456789',
		root: '/',
		displayname,
		mime,
		owner: null,
		permissions,
	})
}

/**
 * Build a viewer handler for tests. Defaults to a handler that accepts everything.
 *
 * @param overrides - Partial handler fields to override the defaults
 */
export function makeHandler(overrides: Partial<IHandler> = {}): IHandler {
	return {
		id: 'test',
		displayName: 'Test handler',
		tagName: 'oca-viewer-test',
		enabled: () => true,
		...overrides,
	}
}

/**
 * Register the given handlers into the global registry used by the viewer.
 *
 * @param handlers - Handlers to register
 */
export function registerTestHandlers(...handlers: IHandler[]): void {
	scope.handlers ??= new Map()
	for (const handler of handlers) {
		scope.handlers.set(handler.id, handler)
	}
}

/**
 * The elements a Vue app is mounted on, among the body's children
 */
export function mountedApps(): Element[] {
	return Array.from(document.body.children).filter((element) => '__vue_app__' in element)
}

/**
 * A deleted picture, as the trash bin lists it in Files: under its DAV root,
 * named with when it was deleted, and with a preview sized for that list.
 *
 * @param id - Its file id
 */
export function makeTrashbinFile(id = 52): File {
	return new File({
		id,
		source: 'https://cloud.example.com/remote.php/dav/trashbin/alice/trash/beach.jpg.d1796042128',
		root: '/trashbin/alice/trash',
		displayname: 'beach.jpg',
		mime: 'image/jpeg',
		owner: 'alice',
		// What the trash bin reports: readable, and deletable for good
		permissions: Permission.READ | Permission.DELETE,
		attributes: {
			hasPreview: true,
			previewUrl: `/index.php/apps/files_trashbin/preview?fileId=${id}&x=32&y=32`,
			'trashbin-filename': 'beach.jpg',
			'trashbin-original-location': 'beach.jpg',
		},
	})
}
