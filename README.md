<!--
  - SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->
# @nextcloud/viewer

[![REUSE status](https://api.reuse.software/badge/github.com/nextcloud-libraries/nextcloud-viewer)](https://api.reuse.software/info/github.com/nextcloud-libraries/nextcloud-viewer)
[![npm](https://img.shields.io/npm/v/@nextcloud/viewer.svg)](https://www.npmjs.com/package/@nextcloud/viewer)

The file viewer used by Nextcloud: a modal for images, video and audio, and the
API apps use to render their own file types in it. Register a handler as a custom
element and your files open in the same viewer as everything else, with
navigation, editing and sharing already wired up.

![The viewer showing an image](https://raw.githubusercontent.com/nextcloud-libraries/nextcloud-viewer/main/.github/screenshot.jpg)

[API documentation](https://nextcloud-libraries.github.io/nextcloud-viewer/)

```sh
npm install @nextcloud/viewer
```

## Usage

This package covers two independent needs. Most apps only have one:

- **Rendering your own file type in the viewer:** [register a handler](#-add-your-own-file-view)
  so files of your mimetype open in the viewer instead of downloading.
- **Opening the viewer from your own code:** [call `getViewer()`](#-open-the-viewer-programmatically),
  e.g. to open an image from a dashboard widget or a search result.

Registering a handler does not require you to also open the viewer yourself, and
opening the viewer does not require registering a handler.

New to it? The [tutorial](#-tutorial-your-first-handler) builds a small handler
from scratch, the sections after it are the reference.

### 🎓 Tutorial: your first handler

Let's show a file type the viewer doesn't know yet. Say your app `myapp` stores
notes as plain text under their own mime, `application/x-myapp-note`, and clicking
one in Files currently just downloads it. By the end of this, it opens in the
viewer, with next and previous, the sidebar and the header actions for free 👋

#### 1. Install the package

```sh
npm install @nextcloud/viewer @nextcloud/files
```

#### 2. Write the view

A normal Vue component. It gets the file as a prop, and tells the viewer when it
is ready, or when it is not:

```vue
<!-- src/views/NoteView.vue -->
<template>
	<pre>{{ text }}</pre>
</template>

<script setup lang="ts">
import type { ViewerEmits, ViewerProps } from '@nextcloud/viewer'

import axios from '@nextcloud/axios'
import { onMounted, ref } from 'vue'

const props = defineProps<ViewerProps>()
const emit = defineEmits<ViewerEmits>()

const text = ref('')

onMounted(async () => {
	try {
		const { data } = await axios.get<string>(props.file.encodedSource, { responseType: 'text' })
		text.value = data
		emit('loaded')
	} catch (error) {
		emit('errored', error as Error)
	}
})
</script>
```

Until `loaded` arrives the viewer shows its spinner, so don't forget it.

> [!NOTE]
> Your element shows one file. Going to the next or previous file mounts a new
> element: `file` never changes on a live one. The same goes for every two files
> compared, for a file shown again after it was saved or failed, and for a
> `<nc-viewer-file>` given another file. The viewer turns its spinner back on
> itself, so `loaded` or `errored` comes once per element, and `onMounted` is
> enough here. The other props (`shown`, `maxWidth`, `maxHeight`, `editing`,
> `turns`, ...) do change while your element is mounted.
>
> An update of the file shown (`files:node:updated`) is handed to the element
> already showing it as its new `file` when it brings nothing new to show: a
> new name, a favourite, the version it already shows. A new version mounts a
> new element, unless your element wrote it: emit `update:file` with the node
> as written before announcing it, and the viewer keeps your element.

#### 3. Register it

This script tells the viewer which files it takes, and how to define the element
that shows them:

```ts
// src/init-viewer.ts
import { t } from '@nextcloud/l10n'
import { registerHandler } from '@nextcloud/viewer'

const tagName = 'myapp-note-view'

registerHandler({
	id: 'myapp-notes',
	displayName: t('myapp', 'Notes'),
	tagName,
	enabled: (nodes) => nodes.every((node) => node.mime === 'application/x-myapp-note'),
	// Only called the first time a note is opened
	onInit: async () => {
		const { defineCustomElement } = await import('vue')
		const { default: NoteView } = await import('./views/NoteView.vue')
		window.customElements.define(tagName, defineCustomElement(NoteView, { shadowRoot: false }))
	},
})
```

`onInit()` keeps your view out of this script. The viewer calls it the first
time it needs the element, and renders the element once the promise has resolved
and the tag is defined.

> [!TIP]
> If your app never opens files itself and only registers a handler, as Text does
> for Markdown and plain text, import from `@nextcloud/viewer/register` instead.
> It has the same `registerHandler`, without the viewer: importing
> `@nextcloud/viewer` also offers your copy as the page's viewer, so your app would
> ship the viewer, its built-in handlers and their dependencies. Your files then
> open in whichever viewer the page mounts, the server's or another app's.

Add it as an entry of your build, next to your other ones:

```js
// vite.config.js
import { createAppConfig } from '@nextcloud/vite-config'

export default createAppConfig({
	'init-viewer': 'src/init-viewer.ts',
})
```

It lands in `js/myapp-init-viewer.mjs`. This script runs on every page, which is
why the view itself is only imported in `onInit()`: the script stays a few lines however
much the view imports.

#### 4. Load it on every page

Files can be opened from any page, not only the Files app, so the registration
goes out with every page the server renders:

```php
// lib/Listener/ViewerListener.php
namespace OCA\MyApp\Listener;

use OCA\MyApp\AppInfo\Application;
use OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\Util;

/** @template-implements IEventListener<BeforeTemplateRenderedEvent> */
class ViewerListener implements IEventListener {
	public function handle(Event $event): void {
		if (!$event instanceof BeforeTemplateRenderedEvent) {
			return;
		}
		Util::addInitScript(Application::APP_ID, 'myapp-init-viewer');
	}
}
```

```php
// lib/AppInfo/Application.php, in register()
$context->registerEventListener(BeforeTemplateRenderedEvent::class, ViewerListener::class);
```

An init script, not a regular one: the viewer reads its handlers when the first
file is opened, and a handler registered after that never shows up.

#### 5. Try it 🎉

Build, reload Files and click one of your notes. It should open in the viewer.
If it downloads instead, check that `js/myapp-init-viewer.mjs` is on the page and
that your file really has the mime your `enabled()` expects.

#### ✨ Opening it yourself

Your app can open the viewer too, say from a list of recent notes. It takes
`@nextcloud/files` nodes, and the most reliable way to get one is to ask WebDAV,
so it carries everything the viewer looks at, permissions included:

```ts
import { getClient, getDefaultPropfind, getRootPath, resultToNode } from '@nextcloud/files/dav'
import { getViewer } from '@nextcloud/viewer'

async function openNote(path: string) {
	const { data } = await getClient().stat(`${getRootPath()}${path}`, { details: true, data: getDefaultPropfind() })
	const node = resultToNode(data)
	await getViewer().open([node], node)
}
```

That's it! The sections below go through every option in detail.

### 🔍 Add your own file view

To show your own file type in the viewer, register a handler with the
[`@nextcloud/viewer`](https://www.npmjs.com/package/@nextcloud/viewer) package.

Handlers are rendered as **native custom elements**, not as Vue components passed
directly to the viewer. You register a custom element with the browser, then
reference it from your handler by its `tagName`.

#### 1. Create your view component

Write a Vue component that consumes the `ViewerProps` props and can emit the
`ViewerEmits` events. The viewer passes the props automatically and reacts to the
emitted events.

```vue
<!-- MyView.vue -->
<template>
	<div>
		<img
			:src="src"
			:style="{ maxHeight: maxHeight + 'px', maxWidth: maxWidth + 'px' }"
			@load="emit('loaded')"
			@error="emit('errored', new Error('Could not load file'))">
	</div>
</template>

<script setup lang="ts">
import type { ViewerEmits, ViewerProps } from '@nextcloud/viewer'
import { computed } from 'vue'

const props = defineProps<ViewerProps>()
const emit = defineEmits<ViewerEmits>()

const src = computed(() => props.file.encodedSource)
</script>
```

`ViewerProps` provides:

| Prop             | Type      | Description                                     |
| ---------------- | --------- | ----------------------------------------------- |
| `file`           | `File`    | The file currently displayed                    |
| `files`          | `File[]`  | The list of files currently opened in the viewer. When comparing, the two compared, the base first |
| `openedFiles`    | `File[]`  | Every file the viewer was opened with, those no handler shows included: what sits next to the file, such as a video's subtitles. Optional |
| `maxHeight`      | `number`  | Max height of the viewer container              |
| `maxWidth`       | `number`  | Max width of the viewer container               |
| `editing`        | `boolean` | Whether the viewer is in editing mode           |
| `isSidebarShown` | `boolean` | Whether the sidebar is shown                    |
| `shown`          | `boolean` | Whether the file has loaded and is on screen. Focus your own content then, e.g. `watch(() => props.shown, (shown) => shown && editor.value?.focus())`. Optional |
| `localSource`    | `string`  | An object URL to show instead of the file, e.g. right after an edit. Optional |
| `turns`          | `number`  | Quarter turns the viewer asks you to show the file rotated by. Optional |
| `comparison`     | `'side-by-side' \| 'differences'` | How the viewer compares `files`, see [comparing two files](#comparing-two-files). Optional |
| `embedded`       | `boolean` | Shown inline by a `<nc-viewer-file>`, outside the viewer: start read-only, no autoplay. You may offer your own switch to editing there. Optional |

`ViewerEmits` lets you emit:

| Event              | Payload   | Description                                                    |
| ------------------ | --------- | ------------------------------------------------------------- |
| `loaded`           | –         | Notify the viewer your component is done loading, once: a new element is mounted for each file |
| `errored`          | `[Error]` | Notify the viewer an error occurred (custom message shown)    |
| `update:canSwipe`  | `[boolean]` | Enable/disable the swipe gesture (e.g. for custom controls) |
| `update:editing`   | `[boolean]` | Notify the viewer the editing mode changed                  |
| `update:playing`   | `[boolean]` | Notify the viewer media plays, so the slideshow waits for it |
| `update:file`      | `[File]`    | You wrote the file you show: the node as written, before `files:node:updated`, so the viewer keeps your element |

Before it downloads the file shown, from its own Download, Ctrl+S or the Files
download action, the viewer dispatches `before-download` on your element. A view
with edits not written yet saves them first: the download waits for the promise
it hands `waitUntil()`, and is cancelled with an error if that promise rejects.

```ts
import type { ViewerBeforeDownloadDetail } from '@nextcloud/viewer'

import { ref, useHost } from 'vue'

// Edits made since the file was last written
const dirty = ref(false)

/**
 * Write the edits to the file, e.g. with a PUT of its new content
 */
async function save(): Promise<void> {
	// …
	dirty.value = false
}

// In the component you hand to `defineCustomElement`: only that one has a
// host, `useHost()` is null in its children
useHost()!.addEventListener('before-download', (event) => {
	if (dirty.value) {
		(event as CustomEvent<ViewerBeforeDownloadDetail>).detail.waitUntil(save())
	}
})
```

#### 2. Define the custom element and register the handler

Turn your component into a custom element with Vue's `defineCustomElement`, define
it on `window.customElements`, then register a handler that points at it via
`tagName`:

```ts
import MyIconSvg from '@mdi/svg/svg/file-image.svg?raw'
import { t } from '@nextcloud/l10n'
import { registerHandler } from '@nextcloud/viewer'
import { defineCustomElement } from 'vue'
import MyView from './MyView.vue'

// A valid custom element tag name: lowercase, must contain a hyphen,
// no consecutive hyphens, no leading/trailing hyphen.
const tagName = 'my-app-viewer'

// Define the custom element. `shadowRoot: false` keeps the element in the
// light DOM so Nextcloud's global styles and CSS variables apply. A tag can
// only be defined once per page, hence the check.
if (!window.customElements.get(tagName)) {
	window.customElements.define(tagName, defineCustomElement(MyView, { shadowRoot: false }))
}

// Register the handler.
registerHandler({
	// Unique identifier for the handler.
	id: 'my-app',

	// Translated, human-readable name shown in the "Open with …" menu.
	displayName: t('myapp', 'My viewer'),

	// The custom element tag name registered above.
	tagName,

	// Optional inline SVG icon for the "Open with …" menu entry.
	iconSvgInline: MyIconSvg,

	// Optional group. When opening a folder, files are collected across all
	// enabled handlers sharing this group, so e.g. an image handler and a
	// video handler in the 'media' group build one combined slideshow.
	group: 'media',

	// Return true when this handler can display the given files.
	enabled: (nodes) => nodes.every((node) => node.mime === 'image/png'),

	// Optional: preload data for the previous/next files so navigation is
	// snappier. Called for neighbouring nodes when a file is opened.
	preload: async (node) => {
		await fetch(node.encodedSource)
	},

	// Optional viewer modal theme: 'dark', 'light' or 'default'.
	theme: 'default',

	// Optional: whether the handler works with end-to-end encrypted files.
	// They are decrypted when fetched from their WebDAV endpoint, a handler
	// fetching from a different endpoint gets ciphertext. True when the
	// component reads the file from `node.encodedSource`.
	supportsEndToEndEncryption: true,
})
```

Defining the element up front puts the view in the script that registers the
handler, and that script runs on every page. To keep it out, leave the
definition to `onInit()`, as the [tutorial](#3-register-it) does: the viewer
calls it the first time it needs the element.

The full handler shape (see the `IHandler` interface):

| Field           | Type                                  | Required | Description                                                        |
| --------------- | ------------------------------------- | -------- | ------------------------------------------------------------------ |
| `id`            | `string`                              | yes      | Unique, non-empty handler identifier                               |
| `displayName`   | `string`                              | yes      | Translated name shown in the "Open with …" menu                    |
| `tagName`       | `string`                              | yes      | Registered custom element tag name (must contain a hyphen)         |
| `enabled`       | `(nodes: File[]) => boolean`          | yes      | Whether the handler can open the given files                       |
| `iconSvgInline` | `string`                              | no       | Inline SVG icon for the menu entry                                 |
| `group`         | `string`                              | no       | Group used to combine handlers when opening a folder               |
| `preload`       | `(node: File) => Promise<void>`       | no       | Preload data for neighbouring files                                |
| `theme`         | `'dark' \| 'light' \| 'default'`      | no       | Viewer modal theme                                                 |
| `canCompare`    | `(nodes: File[]) => boolean`          | no       | Comparing versions of these files is worth offering, see `canCompare(node)` |
| `canShowDifferences` | `(files: File[]) => boolean`     | no       | It can show what changed between these two of its files in one view, see [comparing two files](#comparing-two-files) |
| `supportsEndToEndEncryption` | `boolean`                | no       | Whether the handler supports end-to-end encrypted files            |
| `onInit`        | `() => Promise<void>`                 | no       | Defines the element for `tagName`, called the first time it is needed |

Gotchas:

- `tagName` must be lowercase (letters, digits, `_` and `-`), contain a hyphen,
  and have no leading, trailing or consecutive hyphens. An invalid one throws.
  Custom elements share one registry for the whole page, so start it with your
  app id to avoid clashing with another app's: for the app `your_app`, a good
  name is `your_app-viewer-handler`.
- `id` must be unique **across every app on the page**, not just your own:
  it is not namespaced for you. A collision does not throw: the second
  registration is silently dropped with a console warning, so pick something
  specific to your app (`myapp-image`, not `image`).
- Registering the same handler again, with the same `id` and `tagName`, is
  quietly ignored. That is what happens when several copies of the package
  on a page register the defaults, so there is nothing to guard against.
- Registering after the viewer has already read the handler list is not an
  error either. The handler just never appears in the "Open with …" menu.
  See [step 3](#3-load-your-registration-before-the-viewer) below for why
  that means an init script.

#### 3. Load your registration before the viewer

The handler must be registered **before** the viewer initializes. Load your
registration script from the server side with `\OCP\Util::addInitScript` so it runs
early enough:

```php
\OCP\Util::addInitScript('myapp', 'myapp-viewer-register');
```

That is all the server side there is. There is no event to dispatch and no viewer
script to add: the copy of the library your app bundles offers itself as the
page's viewer, and whichever copy wins is loaded the first time a file is opened.
See [how a page ends up with one viewer](#-how-a-page-ends-up-with-one-viewer)
for what happens in between.

### 🚀 Open the viewer programmatically

If you are not registering a handler, no server-side setup is needed. A plain
`import { getViewer } from '@nextcloud/viewer'` in your regular bundle is enough,
no `\OCP\Util::addInitScript` required: from Nextcloud 36 on, the server ships a
copy of its own and registers the handlers for images, video and audio on every
page.

Importing the package registers nothing by itself. A page the server does not set
up, such as a standalone playground, needs to ask for those handlers, and so does
an app that also runs on Nextcloud 35 or older. Calling it where the server
already has is harmless:

```ts
import { registerDefaultHandlers } from '@nextcloud/viewer'

registerDefaultHandlers()
```

Only call `open()` in response to an actual user interaction, not eagerly at
import or mount time. [How a page ends up with one
viewer](#-how-a-page-ends-up-with-one-viewer) explains why that matters.

Use the public `getViewer()` API to open the viewer from your own code. It returns
a shared `Viewer` instance:

```ts
import { getViewer } from '@nextcloud/viewer'

const viewer = getViewer()

// Open a list of files, optionally starting on a specific file and forcing a
// specific handler by its id. Next and previous follow the order of this list.
await viewer.open(files, files[0], options, 'my-app')

// Open every viewable file of a folder, ordered by name like the files list.
await viewer.openFolder(folder, file, options, 'my-app')

// Open two files side by side for comparison.
await viewer.compare(file, olderVersion, { view: 'differences', handlerId: 'my-app' })
```

Signatures:

- `open(nodes: File[], file?: File, options?: ViewerOptions, handlerId?: string): Promise<ViewerSession>`
- `openFolder(folder: Folder, file?: File, options?: ViewerOptions, handlerId?: string): Promise<ViewerSession>`
- `compare(file: File, base: File, options?: { view?: 'side-by-side' | 'differences', handlerId?: string }): Promise<ViewerSession>`
- `close(): void`

#### Opening a file made in the browser

A file that only exists in the page, like a mail turned into a PDF or a file
picked for upload, can be opened from its object URL. `@nextcloud/files` 4.2 and
newer accept `blob:` sources:

```ts
import { File, Permission } from '@nextcloud/files'

const url = URL.createObjectURL(blob)
const file = new File({
	source: url,
	root: '/',
	displayname: 'invoice.pdf',
	mime: 'application/pdf',
	owner: null,
	// Read-only: there is nothing to save it back to
	permissions: Permission.READ,
})
const session = await getViewer().open([file], file)
session.addEventListener('close', () => URL.revokeObjectURL(url))
```

The handlers for images, video and audio show it as it is, and any other handler
gets it by its mime as usual.

To let the user edit such an image, give the node `Permission.UPDATE`. The
viewer has nowhere to write a `blob:` source, so it hands the edited image back
with a `save` event, and you keep it. The editor stays open until the promise
handed to `waitUntil()` settles. If nothing is handed, or the promise rejects,
the save fails and the edit stays in the editor:

```ts
session.addEventListener('save', ({ detail: { file, blob, waitUntil } }) => {
	waitUntil(replaceStagedImage(file, blob))
})
```

Rotating is not offered for such a file, as it writes the server copy.

#### Following what the viewer does

The viewer tells about itself with events, shaped like the ones handler elements
emit: a `CustomEvent` whose `detail` holds the values.

| Event            | `detail`              | When                                                              |
| ---------------- | --------------------- | ----------------------------------------------------------------- |
| `update:file`    | `[file: File]`        | Another file is shown: next, previous, or the one after a deleted file. Not on `goTo()` |
| `update:editing` | `[editing: boolean]`  | Editing was entered or left                                        |
| `close`          | `[]`                  | The viewer closed                                                  |
| `before-download` | `{ file, waitUntil }` | The file shown is about to be downloaded. The same event the handler's element gets, see above: the download waits for what is handed to `waitUntil()` |
| `save`          | `{ file, blob, waitUntil }` | A file made in the browser was edited, see above: the save waits for what is handed to `waitUntil()`, and fails without it |

`open()`, `openFolder()` and `compare()` resolve with the session of that
opening, which tells its opener only. It hears of the file shown and of editing
until another opening takes over, and of the viewer closing in any case:

```ts
const session = await getViewer().open(files, file)
session.addEventListener('update:file', ({ detail: [shown] }) => updateUrl(shown))
session.addEventListener('close', () => updateUrl(null), { once: true })
```

The viewer itself (`getViewer()`) dispatches the same events for any page,
whoever opened it.

#### Ordering

The viewer never reorders a list you give it. `open()` steps through `nodes` in
the order you pass them, so a list taken from the files list is stepped through
in whatever order the user has it sorted, including a sort the viewer knows
nothing about. Pass the list you are showing, not a list you have re-sorted.

`openFolder()` is the exception, because it fetches the folder itself and a
WebDAV reply has no order worth relying on. It asks the files list how the user
has it sorted and sorts the folder the same way, so paging through it matches
what the user would see in the list. A public share has no such setting, and
neither does a request that fails: both fall back to names ascending.

`ViewerOptions` sets up the opening. All of them are optional:

| Option            | Type                          | Description                                                          |
| ----------------- | ----------------------------- | -------------------------------------------------------------------- |
| `loadMore`        | `() => Promise<File[]>`       | Called to append more files when reaching the end of the list        |
| `canLoop`         | `boolean`                     | Whether navigation loops from last to first and back. Defaults to `true` |
| `startSlideshow`  | `boolean`                     | Whether to start the slideshow on open, given more than one file     |
| `editing`         | `boolean`                     | Open straight into editing mode, for a handler that can edit         |
| `enableSidebar`   | `boolean`                     | Whether to offer the Files sidebar. Defaults to `true`, turn it off for files it cannot resolve, like an old version |
| `view`            | `View`                        | The Files view the viewer was opened from, handed to the file actions in its header |
| `folder`          | `Folder`                      | The folder the files live in, handed to those actions as well        |

#### Comparing two files

`compare(file, base)` shows `file` compared with `base`, an older version of
it: what changed from `base` to `file`. The versions tab passes the current
file, then the version. Side by side, that is two elements, `base` on the left,
each given its own `file`, both given `files: [base, file]` and
`comparison: 'side-by-side'`. A handler finds its side with
`files.indexOf(file)`, and can mark what changed against the other file.

A handler can also show what changed in a single view, an image slider or a
list of changes, say. Its `canShowDifferences(files)` says for which files,
like `enabled()` does for opening them. When it takes both files and says yes,
the viewer offers a "Show differences" toggle in its header and on **D**, and
renders one element with `file`, `files: [base, file]` and
`comparison: 'differences'`. `compare(file, base, { view: 'differences' })`
opens on it. The view chosen is kept until the viewer closes.

`compare()` when viewer is already open compares the new files in it. Their
elements are mounted again, as for every file opened.

### 🖼️ Show a file outside the viewer

To show a file where it is mentioned, as the preview of a file link in a chat
or a document, put a `<nc-viewer-file>` there, give it the file and a size:

```vue
<nc-viewer-file :file.prop="file" style="width: 280px; height: 180px" />
```

`<nc-viewer-file>` is a custom element, not a Vue component. In a Vue
template, tell the compiler, or it tries to resolve it as a component and
warns on every render:

```ts
// vite.config.ts
vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'nc-viewer-file' } } })
```

Where the build does not let you set that, as with `@nextcloud/vite-config`,
render it as a dynamic component, which Vue renders as a plain element
without resolving it:

```vue
<component :is="viewerFileTag" :file.prop="file" />
```

with `viewerFileTag = 'nc-viewer-file'` in the component's data or setup. A
constant rather than a literal, which linters turn into a static `is`. Bind
`file` with `.prop` either way: it is a DOM property, not an attribute.

```ts
const element = document.createElement('nc-viewer-file')
element.file = file
container.append(element)
```

It shows the file with the handler the viewer would open it with, fitted to
its box, and loads nothing of the viewer itself. While the file loads it
shows its blurhash where the server has one. Over the file, a strip names it
and offers to open it in the viewer or to download it, on hover, focus or a
tap. A video waits behind its poster until played, and a sound waits too.

When nothing can show the file, or it fails to, it says so and offers the
download where the share allows it. Put something inside the element, such as
a link of your own, to show that instead. It dispatches `loaded` and
`errored`, as a handler does.

To render the handler's element yourself, `getViewer().elementFor(file)`
names it, once it is defined, or nothing when no handler takes the file.
Give it the props of any handler (`ViewerProps`), with `embedded: true`.

### 🕰️ Nextcloud 35 and older

The library is made for Nextcloud 36, whose server ships a copy of it. Older
servers still ship the viewer app, and the library runs next to it. Checked on
35.0.2:

- Call `registerDefaultHandlers()` yourself: nothing else registers the
  handlers for images, video and audio there.
- Pictures, videos and sounds open in this library's viewer, from your app and
  from the Files list, where its action comes first.
- The viewer app stays enabled, with its own `OCA.Viewer` and Files action. The
  handlers other apps register with `OCA.Viewer` are not this library's.
- Types that need a server preview, like HEIC and TIFF, are not offered: the
  server has no `core.previews.enabled_providers` capability yet.
- The viewer has no settings button, and `?` does not open them: there is no
  server side to keep them on.

> [!WARNING]
> Two viewers on one page is not a supported setup. The library logs a warning
> when it finds the viewer app, and only images, video and audio were checked.

### 🧭 Migrating from `OCA.Viewer`

The `OCA.Viewer` global is gone. Everything is imported from the
[`@nextcloud/viewer`](https://www.npmjs.com/package/@nextcloud/viewer) package
instead, and the viewer works with `@nextcloud/files` nodes rather than the
`fileinfo` objects and path strings it used to take.

| Before                                            | Now                                                            |
| ------------------------------------------------- | -------------------------------------------------------------- |
| `OCA.Viewer.open({ path })`                       | `getViewer().openFolder(folder, file)`                         |
| `OCA.Viewer.open({ path, list })`                 | `getViewer().open(nodes, file)`                                |
| `OCA.Viewer.open({ fileInfo, list })`             | `getViewer().open(nodes, file)`                                |
| `OCA.Viewer.openWith(id, { … })`                  | `getViewer().open(nodes, file, options, id)`                   |
| `OCA.Viewer.open({ …, startSlideshow: true })`    | `getViewer().open(nodes, file, { startSlideshow: true })`      |
| `OCA.Viewer.compare(fileInfo1, fileInfo2)`        | `getViewer().compare(file, base)`                              |
| `OCA.Viewer.close()`                              | `getViewer().close()`                                          |
| `OCA.Viewer.mimetypes.includes(node.mime)`        | `canView(node)`                                                |
| `OCA.Viewer.mimetypesCompare.includes(node.mime)` | `canView(node)`                                                |
| `OCA.Viewer.availableHandlers`                    | `getHandlers()`, `canView(node)` to test one file, `getViewer().elementFor(node)` to render it |
| `OCA.Viewer.registerHandler({ component })`       | `registerHandler({ tagName })`, see above                      |
| `canCompare: true` on a handler                   | `canCompare: (nodes) => true`, and `canCompare(node)` to decide whether to offer it |
| `\OCP\Util::addScript` for the registration        | `\OCP\Util::addInitScript`                                      |
| A listener for `OCA\Viewer\Event\LoadViewer`       | a listener for `BeforeTemplateRenderedEvent`, see the [tutorial](#4-load-it-on-every-page) |
| Dispatching `OCA\Viewer\Event\LoadViewer`          | nothing, the viewer is on every page already                   |

Inside a handler, what used to be read off the global comes in as props:

| Before                     | Now                                                     |
| -------------------------- | ------------------------------------------------------- |
| `OCA.Viewer.file`          | the `file` prop                                         |
| `OCA.Viewer.list`          | the `files` prop                                        |
| `OCA.Viewer.enableSidebar` | no equivalent, it is the opener's option; `isSidebarShown` says whether it is open right now |
| `OCA.Viewer.loadMore`      | no equivalent, the viewer calls it and handles the list |
| `OCA.Viewer.onPrev`, `onNext`, `onClose` | the `update:file` and `close` events of the session `open()` resolves with |
| `OCA.Viewer.canLoop`       | no equivalent, it is the opener's `canLoop` option     |

Two changes are worth calling out because they are not a rename:

Handlers are custom elements now, not Vue components handed to the viewer. A
handler names a `tagName` you have defined on `window.customElements`, which is
what lets the viewer render a handler written in any framework, or none. The
[registration section](#-add-your-own-file-view) walks through it.

Lists and files are `@nextcloud/files` nodes. There is no path-based entry point
any more: build the nodes you already have, or hand `openFolder()` a folder and
let it fetch. `fileinfo` objects are not accepted. A node you build by hand should
carry what a WebDAV response would, `permissions` above all: the viewer hides the
download, rotate and edit actions for a node without them. When in doubt, ask
WebDAV for it, as the [tutorial](#-opening-it-yourself) does.

> [!TIP]
> If you feel like your mime should be integrated in this repo, you can also create
> a pull request with your handler in the `models` directory and its view in the
> `components` directory. Please have a look at what's already here and take example
> of it (e.g. `models/videos.ts` + `components/Videos.vue`). 🙇‍♀️

### 🧩 How a page ends up with one viewer

Several apps on a page can each bundle this library, at different versions. They
must still end up sharing **one** viewer: it is a modal on `document.body` that
owns the history entries, the focus trap and the keyboard handling, and two of
them fighting over those is a bug you can see.

So importing the package does not load a viewer. It registers a *candidate*:

```ts
registerImplementation({ version: __VIEWER_VERSION__, load: () => import('./mount.ts') })
```

Registering costs nothing, and the losing copies never fetch their
implementation chunk at all. The first time something opens a file, the newest
registered candidate is loaded and mounted, once, and every other copy on the
page delegates to it.

Newest, rather than the first to register: script order across apps is not
something anyone controls, so electing the first to arrive would mean the viewer
behaves differently depending on which app's bundle happened to load first.

The handler registry and the elected viewer live under a window key named for
the **handler ABI**, not for this package's version:

```js
window._nc_viewer_scope.handlers_v2
```

Keying it by package version would split the registry on every major release,
and since there is only one viewer, a split registry means handlers that quietly
never open. The key moves only when the shape of `IHandler` itself breaks, at
which point the two generations genuinely cannot share a viewer.

Copies within a major are compatible, so the newest simply wins and nothing is
said about it. Copies from **different majors** are worth a word: the library
warns in the console, naming what it found and which one will run. Only one of
them can, and the apps that pinned the other expect behaviour it may not have.

The election happens once, on the first call to `open()`, `openFolder()` or
`compare()`. Whichever candidate is newest **at that moment** wins, and every
handler registration script on the page runs synchronously during page load, so
by the time a user can click anything, every candidate is already in. Calling
`open()` yourself before that point, e.g. eagerly at import or mount, can elect
a viewer before every app has had the chance to register its handlers.

The entry is kept small on purpose, and `npm run check:size` fails the build if
that stops being true: it walks what the entry reaches without a dynamic import
and checks it against a budget. A single top-level import of a component is
enough to put the whole viewer back on every page of every consumer, and
nothing else would complain.

Two consequences worth knowing:

- Registering a handler is cheap. It costs the handler definition, not the
  viewer, so apps can register on every page without paying for it.
- The server ships a copy too. That copy is the floor: always present, always
  patchable by a server update, and beaten by any app that ships a newer one.
