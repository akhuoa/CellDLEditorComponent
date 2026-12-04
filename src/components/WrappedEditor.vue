<template lang="pug">
    .celldl-editor.flex.flex-col
        main.editor-pane.relative.flex.flex-col.grow
            EditorToolbar.editor-bar-h(
                v-if="!readOnly"
                :leftButtons="toolButtons"
                :rightButtons="panelButtons"
                @button-event="buttonEvent"
            )
            div.svg-container(ref="svgContainer")
                EditorContextMenu(
                    :editorStatus="editorStatus"
                    :menuEvent="contextMenuEvent"
                )
                <!-- context-menu(id="context-menu")  -->
        footer.status-bar
            span.status-msg(ref="statusMsg")
            span.status-pos(ref="statusPos")
        <!-- Tooltips, the context menu, and dropdowns are shown in here (see utils/overlays.ts) -->
        div.celldl-overlay-container(ref="overlayContainer")
</template>

<script setup lang="ts">
/** biome-ignore-all lint/correctness/noUnusedVariables: Vue components and properties arte in fact used */

import * as vue from 'vue'

import primeVueAuraTheme from '@primeuix/themes/aura'
import primeVueConfig from 'primevue/config'

import vueTippy from 'vue-tippy'
import 'tippy.js/dist/tippy.css'

//==============================================================================

import '#root/assets/style.css'
import '#root/assets/icons.css'

import * as vueCommon from '#root/utils/vueCommon'
import { OVERLAY_CONTAINER_KEY, trackOverlayContainer } from '#root/utils/overlays'

import { CellDLDiagram } from '#editor/diagram'
import { CellDLEditor } from '#editor/editor'

import {
    EDITOR_EVENTS_KEY,
    type EditorStateData,
    type EditorStatus,
    type EditorToolButton,
    PANEL_ID
} from '#root/utils/editor-types'

import { ComponentLibraryPlugin } from '#root/plugins'

import { BondgraphPlugin, PLUGIN_ID as BG_PLUGIN_ID } from '#root/plugins/bondgraph'

import { DrawingPlugin, PLUGIN_ID as DRAWING_PLUGIN_ID } from '#root/plugins/drawing'

import { CONNECTION_STYLE_DEFINITIONS } from '#editor/connections'

// WIP import { ElectricalPlugin } from '#root/plugins/electrical'
import type { PopoverEventData, ViewState } from '#root/utils/editor-types'

//import { TestCellDLEditor, testEditor } from '../../tests/editor'

import EditorContextMenu from './contextmenu/EditorContextMenu.vue'
import PropertiesPanel from './panels/PropertiesPanel.vue'
import StylingPanel from './panels/StylingPanel.vue'
import EditorToolbar from './toolbar/EditorToolbar.vue'

//==============================================================================

export type Theme = 'light' | 'dark' | 'system';

//==============================================================================

export type EditorEditCommand = {
    command: 'edit'
    options: {
        action: string
    }
}

export type EditorExportCommand = {
    command: 'export'
    options: {
        action: string
    }
}

export type EditorFileAction = 'close' | 'data' | 'open'

export type EditorFileCommand = {
    command: 'file'
    options: {
        action: EditorFileAction
        data?: string
        kind?: string   // Returned with `EditorData`
        name?: string
    }
}

export type EditorSetStateCommand = {
    command: 'set-state'
    options: {
        action: string
    }
}

export type EditorViewCommand = {
    command: 'view'
    options: ViewState
}

export type CellDLEditorCommand = EditorEditCommand
                                | EditorExportCommand
                                | EditorFileCommand
                                | EditorSetStateCommand
                                | EditorViewCommand

//==============================================================================

export type DiagramClickEvent = {
    id: string
}

export interface CellDLEditorProps {
    editorCommand?: CellDLEditorCommand
    readOnly?: boolean
    theme?: Theme
}
export type EditorData = {
    data: string
    kind?: string
}

//==============================================================================
//==============================================================================

// Setup PrimeVue's theme, vue-tippy, and our plugins

const crtInstance = vue.getCurrentInstance()

const componentLibraryPlugin = new ComponentLibraryPlugin()

if (crtInstance) {
    const app = crtInstance.appContext.app

    if (!app.config.globalProperties.$primevue) {
        app.use(primeVueConfig as unknown as vue.Plugin, {
            theme: {
                preset: primeVueAuraTheme,
                options: {
                    darkModeSelector: '.celldl-dark-mode'
                }
            }
        })
    }

    // Install vue-tippy once per app, as several editors may be in it. (Its plugin
    // registers a `tippy` directive but no global property, so check for that.)
    if (!app.directive('tippy')) {
        app.use(vueTippy)
    }

    // Register our Bondgraph and Drawing plugins with the component library manager

    componentLibraryPlugin.registerPlugin(new BondgraphPlugin())
    componentLibraryPlugin.registerPlugin(new DrawingPlugin())

// WIP    componentLibraryPlugin.registerPlugin(new ElectricalPlugin())
}

//==============================================================================
//==============================================================================

const svgContainer = vue.ref(null)
const statusMsg = vue.useTemplateRef<HTMLElement>('statusMsg')
const statusPos = vue.useTemplateRef<HTMLElement>('statusPos')
const overlayContainer = vue.useTemplateRef<HTMLElement>('overlayContainer')

// Our child components show their overlays in our overlay container
vue.provide(OVERLAY_CONTAINER_KEY, overlayContainer)

let stopTrackingOverlayContainer: (() => void)|undefined

let celldlDiagram: CellDLDiagram|undefined

// Plugins need to be initialised before creating the editor

const celldlEditor: CellDLEditor = new CellDLEditor(componentLibraryPlugin)

//const celldlEditor: TestCellDLEditor = new TestCellDLEditor()

// Our child components send their events to our editor
vue.provide(EDITOR_EVENTS_KEY, celldlEditor.events)

//==============================================================================

const editorStatus = vue.ref<EditorStatus>({})

const props = defineProps<CellDLEditorProps>()

const emit = defineEmits<{
    'editor-data': [data: EditorData],
    'diagram-click': [detail: DiagramClickEvent],
    'editor-state': [state: EditorStateData]
}>()

// Let our host know when the diagram has been changed

celldlEditor.events.addEventListener('editor-status', (event: Event) => {
    const status: EditorStatus = (<CustomEvent>event).detail.status
    editorStatus.value = status
    emit('editor-state', { status })
})

// and when one of its components or connections has been clicked

celldlEditor.events.addEventListener('diagram-click', (event: Event) => {
    emit('diagram-click', (<CustomEvent<DiagramClickEvent>>event).detail)
})

//==============================================================================

vueCommon.useTheme().setTheme(props.theme)

vue.watch(
    () => props.theme,
    () => {
        vueCommon.useTheme().setTheme(props.theme)
    }
)

//==============================================================================

// Set the default component from the component library

// biome-ignore lint/style/noNonNullAssertion: some plugin has a selected template
const defaultComponent = componentLibraryPlugin.getSelectedTemplate()!

//==============================================================================

function despatchToolbarEvent(type: string, source: string, value: boolean|string) {
    celldlEditor.events.dispatchEvent(
        new CustomEvent('toolbar-event', {
            detail: {
                type,
                source,
                value
            }
        })
    )
}

//==============================================================================

// Pass 'context-menu' events from the editor to the context menu's component

const contextMenuEvent = vue.ref<{event?: Event}>({})

celldlEditor.events.addEventListener('open-context-menu', (event: Event) => {
    contextMenuEvent.value = (<CustomEvent>event).detail
})

//==============================================================================
//==============================================================================

// Build the left toolbar buttons: SelectTool + tools from plugins (bondgraph and drawing)

const SELECT_TOOL_ID = 'editor-select-tool'

const toolButtons = vue.ref<EditorToolButton[]>([
    {
        toolId: SELECT_TOOL_ID,
        active: true,
        prompt: 'Selection tool',
        icon: 'lucide-MousePointer'
    }
])

let buttonGroupId = 1

// Add bond graph tool buttons
const bgPlugin = componentLibraryPlugin.getPlugin(BG_PLUGIN_ID)
if (bgPlugin) {
    for (const buttonGroup of bgPlugin.toolButtons()) {
        toolButtons.value.push({ toolId: `separator-${buttonGroupId}`, prompt: '', separator: true })
        toolButtons.value.push(...buttonGroup)
        buttonGroupId += 1
    }
}

// Add drawing tool buttons
const drawingPlugin = componentLibraryPlugin.getPlugin(DRAWING_PLUGIN_ID)
if (drawingPlugin) {
    for (const buttonGroup of drawingPlugin.toolButtons()) {
        toolButtons.value.push({ toolId: `separator-${buttonGroupId}`, prompt: '', separator: true })
        toolButtons.value.push(...buttonGroup)
        buttonGroupId += 1
    }
}

//==============================================================================

const panelButtons = vue.ref<EditorToolButton[]>([
    {
        toolId: PANEL_ID.PROPERTIES_PANEL,
        prompt: 'Properties',
        icon: 'lucide-Settings',
        panel: vue.markRaw(PropertiesPanel)
    },
    {
        toolId: PANEL_ID.METADATA_PANEL,
        prompt: 'Metadata',
        icon: 'lucide-FileCode',
        panel: vue.markRaw(PropertiesPanel)
    },
    {
        toolId: PANEL_ID.STYLE_PANEL,
        prompt: 'Style',
        icon: 'lucide-Paintbrush',
        panel: vue.markRaw(StylingPanel)
    }
])

//==============================================================================

function resetToolBars() {
    // Set SelectTool as the only active tool button

    for (const toolButton of toolButtons.value) {
        toolButton.active = toolButton.toolId === SELECT_TOOL_ID
    }

    // Hide any open panel
    // FUTURE: reset to default panel tool
}

vue.watch(
    () => props.readOnly,
    (readOnly) => {
        resetToolBars()
        celldlEditor.readOnly = !!readOnly
    },
    { immediate: true }
)

//==============================================================================

async function buttonEvent(toolId: PANEL_ID, active: boolean) {

    if (toolId.startsWith(`${BG_PLUGIN_ID}/`)) {
        const componentId = toolId.slice(BG_PLUGIN_ID.length + 1)

        // Check if this is a component template
        const template = bgPlugin?.componentLibrary.templates.find(t => t.id === componentId)
        if (template) {
            // Async-load the image to obtain its natural dimensions for placement
            const dims = await new Promise<{ width: number; height: number }>(resolve => {
                const img = new Image()
                img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
                img.src = template.imageData
            })
            celldlEditor.events.dispatchEvent(
                new CustomEvent('component-selected', {
                    detail: {
                        id: toolId,
                        centre: { x: dims.width / 2, y: dims.height / 2 },
                        offset: { x: 0, y: 0 }
                    }
                })
            )
        } else {
            // Bond graph connection style
            celldlEditor.events.dispatchEvent(
                new CustomEvent('connection-style', {
                    detail: { style: componentId }
                })
            )
        }
    } else if (toolId.startsWith(`${DRAWING_PLUGIN_ID}/`)) {
        const drawingToolId = toolId.slice(DRAWING_PLUGIN_ID.length + 1)
        celldlEditor.events.dispatchEvent(
            new CustomEvent('celldl-drawing', {
                detail: { tool: drawingToolId }
            })
        )
    } else {
        // Standard toolbar event (SelectTool, panel open/close)
        despatchToolbarEvent('state', toolId, active)
    }
}

//==============================================================================
//==============================================================================

vue.watch(
    () => props.editorCommand,
    async () => {
        if (props.editorCommand?.command === 'file') {
            const command = props.editorCommand as EditorFileCommand
            const options = command.options
            if  (options.action === 'close') {
                resetToolBars()
                celldlDiagram = new CellDLDiagram('', '', celldlEditor)
                await celldlEditor.editDiagram(celldlDiagram)
            } else if (options.action === 'open') {
                resetToolBars()
                if (options.data !== undefined) {
                    try {
                        celldlDiagram = new CellDLDiagram(options?.name || '', options.data, celldlEditor)
                        await celldlEditor.editDiagram(celldlDiagram)
                    } catch(err) {
                        emit('editor-state', {
                            error: `Cannot open ${options?.name} -- invalid CellDL file?\n\n${err}`
                        })
                    }
                }
            } else if (options.action === 'data') {
                const celldl = await celldlDiagram?.serialise()
                emit('editor-data', {
                    data: celldl,
                    kind: options.kind
                } as EditorData)
            }
        } else if (props.editorCommand?.command === 'edit') {
            const command = props.editorCommand as EditorEditCommand
            const options = command.options
            if (options.action === 'clean') {
                celldlDiagram!.context.undoRedo.clean()
            }
        } else if (props.editorCommand?.command === 'set-state') {
            const command = props.editorCommand as EditorSetStateCommand
            const options = command.options
            if (options.action === 'reset-tools') {
                resetToolBars()
            }
        } else if (props.editorCommand?.command === 'view') {
            const command = props.editorCommand as EditorViewCommand
            celldlDiagram?.context.editGuides.setState(command.options)
        }
    }
)

//==============================================================================

let unmounted = false

vue.onMounted(async () => {
    if (overlayContainer.value) {
        stopTrackingOverlayContainer = trackOverlayContainer(overlayContainer.value)
    }
    if (svgContainer.value) {
        const svgContainerElement: HTMLElement = svgContainer.value
        window.setTimeout(async () => {
            if (unmounted) {
                return
            }
            if (svgContainerElement.clientWidth === 0 || svgContainerElement.clientHeight === 0) {
                console.error('zero sized container!!')
            }
            celldlEditor.mount(svgContainerElement, statusMsg.value, statusPos.value)

            // Create a new diagram in the editor's window
            celldlDiagram = new CellDLDiagram('', '', celldlEditor)
            await celldlEditor.editDiagram(celldlDiagram)

//            testEditor(celldlEditor)
            emit('editor-state', {
                ready: true
            })
        })
    }
})

vue.onBeforeUnmount(() => {
    stopTrackingOverlayContainer?.()
})

vue.onUnmounted(() => {
    unmounted = true
    celldlEditor.destroy()
    celldlDiagram = undefined
})

//==============================================================================
//==============================================================================
</script>

<style scoped>
.editor-pane {
    min-height: calc(100% - 1.6em);
}
.editor-bar-h {
    height: 40px;
    width: 100%;
    overflow: visible;
    border: 2px solid var(--editor-border-color);
    background-color: var(--editor-statusbar-background);
}
.svg-container {
    margin:  0;
    border: 2px solid var(--editor-border-color);
    flex: 1;
    min-height: 0;
    overflow: hidden;
    position: relative;     /* The diagram's (absolutely positioned) host fills us */
}
.editor-bar-h + .svg-container {
    border-top-width: 0;
}
.hidden {
    display: none;
}
.status-bar {
    min-height: 1.6em;
    border-top: 1px solid var(--editor-border-color);
    padding-left: 16px;
    padding-right: 16px;
    background-color: var(--editor-statusbar-background);
}
.status-msg.error {
    color: red;
}
.status-msg.warn {
   color: blue;
}
.status-pos {
    float: right;
}
.celldl-overlay-container {
    position: fixed;
    top: 0;
    left: 0;
    /* The viewport's size, so that overlays (which are absolutely positioned within the
       container) have the same room to lay out as in the document's body. (With no
       width, a tooltip would shrink to its narrowest width.) */
    width: 100vw;
    height: 100vh;
    overflow: visible;
    pointer-events: none;
    z-index: 99999;
}
.celldl-overlay-container > :deep(*) {
    pointer-events: auto;
}
</style>
