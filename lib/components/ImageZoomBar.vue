<!--
  - SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div class="image-zoom-bar" role="toolbar" :aria-label="t('Zoom')">
		<NcButton
			variant="tertiary-no-background"
			:aria-label="t('Zoom out')"
			:title="t('Zoom out (-)')"
			:disabled="zoomRatio <= 1"
			@click="emit('zoomOut')">
			<template #icon>
				<MinusIcon :size="20" />
			</template>
		</NcButton>
		<span class="image-zoom-bar__level" aria-live="polite">{{ level }}</span>
		<NcButton
			variant="tertiary-no-background"
			:aria-label="t('Zoom in')"
			:title="t('Zoom in (+)')"
			:disabled="zoomRatio >= zoomLimit"
			@click="emit('zoomIn')">
			<template #icon>
				<PlusIcon :size="20" />
			</template>
		</NcButton>
		<NcButton
			variant="tertiary-no-background"
			:aria-label="t('Fit to screen')"
			:title="t('Fit to screen (0)')"
			:disabled="zoomRatio <= 1"
			@click="emit('reset')">
			<template #icon>
				<FitToScreenOutlineIcon :size="20" />
			</template>
		</NcButton>
	</div>
</template>

<script setup lang="ts">
import { getCanonicalLocale } from '@nextcloud/l10n'
import { computed } from 'vue'
import NcButton from '@nextcloud/vue/components/NcButton'
import FitToScreenOutlineIcon from 'vue-material-design-icons/FitToScreenOutline.vue'
import MinusIcon from 'vue-material-design-icons/Minus.vue'
import PlusIcon from 'vue-material-design-icons/Plus.vue'
import { t } from '../utils/l10n.ts'

const props = defineProps<{
	/** How far the picture is zoomed in, 1 being fitted to the screen */
	zoomRatio: number
	/** The furthest it zooms in */
	zoomLimit: number
}>()

const emit = defineEmits<{
	zoomIn: []
	zoomOut: []
	reset: []
}>()

// Written as the user's locale does: 250 %, %250…
const percent = new Intl.NumberFormat(getCanonicalLocale(), { style: 'percent', maximumFractionDigits: 0 })

// Fitted is the size the picture opens at, whatever percentage of its own
// pixels that is: a percentage there would read differently for every picture
const level = computed(() => props.zoomRatio <= 1
	? t('Fit')
	: percent.format(props.zoomRatio))
</script>

<style scoped lang="scss">
.image-zoom-bar {
	position: absolute;
	inset-block-end: calc(var(--default-grid-baseline) * 3);
	inset-inline-start: 50%;
	transform: translateX(-50%);
	display: flex;
	align-items: center;
	gap: 2px;
	padding: 2px;
	border-radius: var(--border-radius-pill);
	// Over the picture, whatever its colours: the viewer's dark backdrop
	background-color: rgba(23, 23, 23, .86);
	box-shadow: 0 2px 12px rgba(0, 0, 0, .5);
	color: #fff;
	--color-main-text: #fff;

	[dir="rtl"] & {
		transform: translateX(50%);
	}

	&__level {
		min-width: 58px;
		text-align: center;
		font-variant-numeric: tabular-nums;
	}
}
</style>
