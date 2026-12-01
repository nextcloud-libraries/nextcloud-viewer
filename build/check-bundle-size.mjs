/*
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

/**
 * Guard what importing this package costs.
 *
 * Registering a handler has to stay cheap: an app does it on every page, and
 * the viewer itself is meant to arrive only when a file is opened. That holds
 * as long as nothing the entry reaches *statically* drags the viewer in with
 * it, which a single top-level import of a component is enough to undo — the
 * build still succeeds, the bundle just quietly grows by a few hundred
 * kilobytes on every page of every consumer.
 *
 * So this walks the static import graph from the entry, adds it up, and fails
 * if it is bigger than it should be or if a chunk that must be lazy turns up
 * in it.
 */

/**
 * What the entry may cost, gzipped, before anyone has opened a file. Raised
 * from 10 kB for <nc-viewer-file>, defined on every page, and the default
 * handlers defining their elements when first needed, then to 11.5 kB for
 * the Files action opening a video from its subtitles, which Files asks of
 * every file it lists
 */
const BUDGET_GZIP = 11.5 * 1024

/** Chunks that must only ever be reached through a dynamic import */
const MUST_BE_LAZY = ['mount', 'mountViewerFile', 'Images', 'Videos', 'Audios', 'ImageEditor', 'usePlyrPlayer', 'translations']

/**
 * Packages a page must not pay for unless it opens something needing them.
 *
 * The chunk names above only catch this library's own code. These are
 * dependencies, which leave the bundle as bare specifiers and so never
 * appear there: the canvas library and the editor built on it, and the
 * score renderer, which is two megabytes by itself. And Vue itself: every
 * app bundles its own copy of this library, and one importing Vue at the top
 * level has each of them load its own Vue runtime on every page, 46 kB
 * gzipped for Text (#199).
 */
const MUST_BE_LAZY_PACKAGES = ['konva', 'opensheetmusicdisplay', '@nextcloud/image-editor', 'vue']

const ENTRY = 'dist/index.mjs'

/**
 * Every file reachable from the entry without a dynamic import.
 *
 * Bare specifiers are externals the consumer already has, so they cost
 * nothing here; only relative imports are part of what we ship.
 *
 * @param entry the file to start from
 */
function staticGraph(entry) {
	const seen = new Set()
	/** Dependencies reached without a dynamic import */
	const packages = new Set()
	const queue = [entry]

	while (queue.length > 0) {
		const file = queue.shift()
		if (seen.has(file)) {
			continue
		}
		seen.add(file)

		const source = readFileSync(file, 'utf8')

		// A dependency leaves the bundle as a bare specifier, so it is never
		// one of the chunks walked below. Matched on the whole statement
		// rather than on the quotes, because every string has quotes.
		for (const statement of source.matchAll(/(?:^|[\s;}])(?:import|export)\s+(?:[^'";]*?\sfrom\s+)?["']([^."'][^"']*)["']/gm)) {
			packages.add(statement[1])
		}

		// `import x from "./y"` and `export … from "./y"`, but never `import("./y")`
		for (const match of source.matchAll(/(?<!\bimport\s*\(\s*)["']([^"']+)["']/g)) {
			const specifier = match[1]
			if (!specifier.startsWith('.')) {
				continue
			}
			const before = source.slice(Math.max(0, match.index - 30), match.index)
			if (/import\s*\($/.test(before)) {
				continue
			}
			if (!/\b(from|import|export)\b[^;]*$/.test(before)) {
				continue
			}
			queue.push(resolve(dirname(file), specifier))
		}
	}

	return { files: [...seen], packages: [...packages] }
}

const { files, packages } = staticGraph(resolve(ENTRY))
let raw = 0
let gzip = 0

console.info('What importing @nextcloud/viewer costs before a file is opened:\n')
for (const file of files.sort()) {
	const contents = readFileSync(file)
	raw += contents.length
	gzip += gzipSync(contents).length
	console.info(`  ${String(contents.length).padStart(8)}  ${relative(process.cwd(), file)}`)
}
console.info(`\n  ${String(raw).padStart(8)}  total, ${(gzip / 1024).toFixed(1)} kB gzipped (budget ${(BUDGET_GZIP / 1024).toFixed(1)} kB)\n`)

console.info(`  dependencies: ${packages.sort().join(', ') || 'none'}\n`)

const eager = files.map((file) => file.replace(/.*\/([^/]+)\.mjs$/, '$1'))
const leaked = MUST_BE_LAZY.filter((chunk) => eager.includes(chunk))
const leakedPackages = MUST_BE_LAZY_PACKAGES.filter((name) => packages.some((used) => used === name || used.startsWith(`${name}/`)))

if (leakedPackages.length > 0) {
	console.error(`These are only needed once a file is open, and something imports them at the top level: ${leakedPackages.join(', ')}`)
	process.exit(1)
}

if (leaked.length > 0) {
	console.error(`These are meant to load only when a file is opened, and something imports them at the top level: ${leaked.join(', ')}`)
	process.exit(1)
}

if (gzip > BUDGET_GZIP) {
	console.error(`The entry is ${(gzip / 1024).toFixed(1)} kB gzipped, over the ${(BUDGET_GZIP / 1024).toFixed(1)} kB budget.`)
	console.error('Either something now imports the viewer statically, or the budget needs raising on purpose.')
	process.exit(1)
}

console.info('Within budget.')
