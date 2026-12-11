/******************************************************************************

CellDL Editor

Copyright (c) 2022 - 2025 David Brooks

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

******************************************************************************/
/** biome-ignore-all lint/style/noNonNullAssertion: values known to be non null */

import * as vue from 'vue'
import { useTippy } from "vue-tippy"

import { OVERLAY_CONTAINER_CLASS, overlayContainerFor } from '#root/utils/overlays'

// Only used inside each editor's shadow root, where diagram content is styled via `:host` rules
import svgContentCss from '#root/assets/svgContent.css?inline'

import type { CellDLObject } from '#editor/celldlObjects'
import { PathDrag } from '#editor/connections/pathdrag'
import { PathMaker, type PathNode } from '#editor/connections/pathmaker'
import type { TemplateEventDetails } from '#editor/components'
import { objectMetadataTemplate, ObjectPropertiesPanel } from '#editor/components/properties'
import type { CellDLDiagram } from '#editor/diagram'
import { SelectionSet } from '#editor/diagram/selectionset'
import type { ArrangeUndoState, MoveUndoState, UndoRedo } from '#editor/diagram/undoredo'
import { round } from '#editor/utils'

import { PANEL_ID, type EditorStatus } from '#root/utils/editor-types'
import { type Point, type PointLike, PointMath } from '#root/utils/points'
import { loadImages } from '#root/utils/svgUtils'
import type { StringProperties } from '#root/utils/types'
import type { ComponentLibraryPlugin } from '#root/plugins'

//==============================================================================

import { EDITOR_ACTION, keycodeToEditorAction, keyName } from './actions'
import { arrangedComponentCentres, arrangedPaths, type COMPONENT_ARRANGEMENT,
         minimumComponentsForArranging, SQUARE_UP_TOLERANCE } from './arrange'
import { DEFAULT_VIEW_STATE } from './defaults'
import type { EditorFrame } from './editorframe'
import { EDITOR_GRID_CLASS } from './editguides'
import { PanZoom } from './panzoom'
import { BoxMaker } from './boxmaker'

//==============================================================================

// Set the CSS variables that style a compartment as it is being drawn

import {
    COMPARTMENT_BACKGROUND,
    MEMBRANE_COLOUR,
    MEMBRANE_CORNER_RADIUS,
    MEMBRANE_GAP,
    MEMBRANE_STROKE_WIDTH
} from '#root/utils/styling'

// Variables used by the diagram's stylesheet (`svgContent.css`). They are defined on the
// diagram's shadow host (see `CellDLEditor.mount()`), rather than on the document's
// `<html>` element, so that they don't affect the editor's host.
const DIAGRAM_VARIABLES_CSS = `:host {
    --editor-compartment-fill: ${COMPARTMENT_BACKGROUND};
    --editor-membrane-colour: ${MEMBRANE_COLOUR};
    --editor-membrane-gap: ${MEMBRANE_GAP};
    --editor-membrane-radius: ${MEMBRANE_CORNER_RADIUS};
    --editor-membrane-width: ${MEMBRANE_STROKE_WIDTH};
}`

//==============================================================================

/****  WIP
const SVG_CLOSE_DISTANCE = 2   // Pointer is close to object in SVG coords
                               // c.f. stroke-width (for connections)??
WIP ****/

//==============================================================================

const MAX_POINTER_CLICK_TIME = 200 // milliseconds
const HOVER_TOOLTIP_DELAY = 600    // milliseconds

//==============================================================================

enum EDITOR_MODE {
    Selecting = 'SELECTING',
    PathDrawing = 'DRAW-PATH',
    AddingComponent = 'ADD-COMPONENT',
    DrawCompartment = 'DRAW-COMPARTMENT',
    DrawRegion = 'DRAW-REGION'
}

const DEFAULT_EDITOR_MODE = EDITOR_MODE.Selecting

//==============================================================================

// Is a key event from an element that takes text input (e.g. a field in a panel)?

function fromEditableElement(event: KeyboardEvent): boolean {
    const target = event.composedPath()[0]
    return target instanceof HTMLElement
        && (target.isContentEditable
         || target instanceof HTMLInputElement
         || target instanceof HTMLTextAreaElement
         || target instanceof HTMLSelectElement)
}

// Is a key event from one of the editor's overlays (the context menu, a dropdown)?

function fromOverlay(event: KeyboardEvent): boolean {
    return event.composedPath().some((node) => {
        return node instanceof Element && node.classList.contains(OVERLAY_CONTAINER_CLASS)
    })
}

//==============================================================================

export function getElementId(element: SVGGraphicsElement): string {
    return element.dataset.parentId
        ? element.dataset.parentId
        : element.classList.contains('parent-id')
          ? element.parentElement?.id || ''
          : element.id
}

//==============================================================================

class EditorStatusInstance implements EditorStatus {
    canPaste: boolean = false
    canUndo: boolean = false
    diagramModified: boolean = false
    haveBentConnections: boolean = false
    haveArrangeableComponents: boolean = false
    haveDistributableComponents: boolean = false
    haveGroupSelection: boolean = false
    haveSelection: boolean = false
}

//==============================================================================

export type PointerEventHandler = (eventType: string, svgElement: SVGGraphicsElement, svgCoords: PointLike) => boolean

//==============================================================================

const SVG_PANEL_ID = 'svg-panel'

export class CellDLEditor {
    #container: HTMLElement | null = null
    #shadowHost: HTMLElement | null = null
    #shadowRoot: ShadowRoot | null = null
    #statusMsg: HTMLElement | null = null
    #statusPos: HTMLElement | null = null
    #statusStyle: string = ''

    #celldlDiagram: CellDLDiagram | null = null
    #svgDiagram: SVGSVGElement | null = null
    #editorFrame: EditorFrame | null = null
    #moveUndoState: MoveUndoState | null = null
    #undoRedo: UndoRedo | null = null

    #panning: boolean = false
    #panzoom: PanZoom | null = null
    protected pointerMoved: boolean = false
    protected moving: boolean = false
    protected moved: boolean = false
    #moveSelection: boolean = false

    #editorMode: EDITOR_MODE = DEFAULT_EDITOR_MODE
    #editorStatus: EditorStatus = new EditorStatusInstance()
    #readOnly: boolean = false

    #dragging: boolean = false
    // Aborting this removes all the DOM event listeners added by `mount()`
    #listeners: AbortController | null = null

    #pathMaker: PathMaker | null = null
    #nextPathNode: PathNode | null = null
    #pathDrag: PathDrag

    #currentTemplateDetails: TemplateEventDetails | null = null
    #drawConnectionSettings: StringProperties = {}

    // Keep:
    // * Current object that the pointer is over
    // * Set of active objects -- either currentObject or set of selectedObjects
    // * set of selected objects.
    #activeObjects: Map<string, CellDLObject> = new Map()
    protected currentObject: CellDLObject | null = null
    protected selectionSet: SelectionSet = new SelectionSet(this)

    // Auto close selection box on pointer up, keeping enclosed objects selected
    #boxMaker: BoxMaker | null = null
    #boxMaking: boolean = false

    #pointerDownTime: number = 0
    #pointerEventHandlers: Map<string, PointerEventHandler> = new Map()

    #componentLibraryPlugin: ComponentLibraryPlugin

    #openPanel: ObjectPropertiesPanel | undefined = undefined
    #panels: Map<PANEL_ID, ObjectPropertiesPanel>
    #tooltip: vue.Ref|undefined
    #tooltipElement: HTMLElement|undefined
    #tooltipStyle: string = ''
    #hoverTimer: ReturnType<typeof setTimeout>|undefined

    // Events between this editor and its UI (toolbars, panels, context menu) are sent
    // via this target rather than `document` as there may be several editors on a page
    readonly events = new EventTarget()

    constructor(componentLibraryPlugin: ComponentLibraryPlugin) {
        const editor = this
        this.#pathDrag = new PathDrag({
            get celldlDiagram() { return editor.#celldlDiagram },
            get canStartPath() {
                return editor.#editorMode === EDITOR_MODE.Selecting && editor.#celldlDiagram !== null
                    && !editor.moving && !editor.#panning && editor.#boxMaker === null
            },
            get pathStyle() { return editor.#drawConnectionSettings.style },
            objectAt: (element) => editor.#celldlDiagram?.objectById(getElementId(element)) ?? null,
            hideTooltip: () => editor.#hideTooltip(),
            click: (event, object) => editor.#selectionClickEvent(event, object.svgElement!, object)
        })

        // Add a handler for events from toolbar buttons and popovers
        this.events.addEventListener('toolbar-event', this.#toolBarEvent.bind(this))
        this.events.addEventListener('component-selected', this.#componentTemplateSelectedEvent.bind(this))
        this.events.addEventListener('component-drag', this.#componentTemplateDragEvent.bind(this))
        this.events.addEventListener('connection-style', this.#connectionStyleEvent.bind(this))
        this.events.addEventListener('celldl-drawing', this.#celldlDrawingEvent.bind(this))

        // Add handler for events from panels
        this.events.addEventListener('panel-event', this.#panelEvent.bind(this))
        this.events.addEventListener('style-event', this.#styleEvent.bind(this))

        // Handle click events on control points
        this.events.addEventListener('select-object', this.#objectClickEvent.bind(this))

        this.#componentLibraryPlugin = componentLibraryPlugin
        this.#panels = new Map([
            [
                PANEL_ID.METADATA_PANEL, new ObjectPropertiesPanel(PANEL_ID.METADATA_PANEL, [
                    objectMetadataTemplate(),
                    ...componentLibraryPlugin.getPanelTemplates(PANEL_ID.METADATA_PANEL)
                ])
            ],
            [
                PANEL_ID.PROPERTIES_PANEL, new ObjectPropertiesPanel(PANEL_ID.PROPERTIES_PANEL,
                    componentLibraryPlugin.getPanelTemplates(PANEL_ID.PROPERTIES_PANEL)
                )
            ],
            [
                PANEL_ID.STYLE_PANEL, new ObjectPropertiesPanel(PANEL_ID.STYLE_PANEL,
                    componentLibraryPlugin.getPanelTemplates(PANEL_ID.STYLE_PANEL)
                )
            ]
        ])
    }

    mount(svgContainer: HTMLElement, statusMsg: HTMLElement|null = null, statusPos: HTMLElement|null = null) {
        // Elements are passed in, not looked up by id, as a page may have several editors
        this.#container = svgContainer
        this.#listeners = new AbortController()
        const signal = this.#listeners.signal
        this.#statusMsg = statusMsg
        this.#statusPos = statusPos

        // The diagram is shown in a shadow tree so that its stylesheet and element ids
        // (`<defs>`, `url(#...)` references, object ids) don't affect, and aren't
        // affected by, the page or any other editor on the page.
        const shadowHost = document.createElement('div')
        shadowHost.classList.add('celldl-diagram-host')
        // The diagram must not affect the container's size: the container is sized by the
        // editor's layout and the diagram's viewBox is then set from the container's size.
        // (A content-sized host feeds back into a resize loop and pushes the status bar
        // out of view.) The container is `position: relative` (see `WrappedEditor.vue`).
        shadowHost.style.cssText = 'position: absolute; inset: 0; overflow: hidden;'
        this.#container.prepend(shadowHost)
        this.#shadowHost = shadowHost
        this.#shadowRoot = shadowHost.attachShadow({ mode: 'open' })
        const shadowStyle = document.createElement('style')
        // The diagram fills the host (`display: block` so no space is added below it)
        shadowStyle.textContent = `${svgContentCss}\n${DIAGRAM_VARIABLES_CSS}\n:host > svg { display: block; width: 100%; height: 100%; }`
        this.#shadowRoot.append(shadowStyle)

        // Create a panzoom handler
        this.#panzoom = new PanZoom(this.#container)

        // Set up event handlers. These are on the shadow root so that `event.target`
        // is the actual diagram element, not the shadow host. (`pointerover` and
        // `pointerout` between elements in the diagram don't propagate out of the
        // shadow tree at all.)
        const shadowRoot = this.#shadowRoot
        shadowRoot.addEventListener('click', this.#pointerClickEvent.bind(this) as EventListener, { signal })
        shadowRoot.addEventListener('dblclick', this.#pointerDoubleClickEvent.bind(this) as EventListener, { signal })

        shadowRoot.addEventListener('pointerover', this.#pointerOverEvent.bind(this) as EventListener, { signal })
        shadowRoot.addEventListener('pointerout', this.#pointerOutEvent.bind(this) as EventListener, { signal })

        shadowRoot.addEventListener('pointerdown', this.#pointerDownEvent.bind(this) as EventListener, { signal })
        shadowRoot.addEventListener('pointermove', this.#pointerMoveEvent.bind(this) as EventListener, { signal })
        shadowRoot.addEventListener('pointerup', this.#pointerUpEvent.bind(this) as EventListener, { signal })
        this.#container.addEventListener('pointerleave', () => {
            // Clear the status bar when the pointer leaves the canvas
            this.#clearStatus()
            this.#pathDrag.pointerLeave()
        }, { signal })

        // Keyboard handlers. These are on the editor's own root element, so an editor only
        // acts on keys while focus is somewhere inside it (its canvas, toolbar or panels).
        // A hidden editor can't have focus, so is never changed by the keyboard. The canvas
        // is made focusable so that clicking in the diagram gives the editor focus.
        const editorRoot = svgContainer.closest<HTMLElement>('.celldl-editor') ?? svgContainer
        if (!this.#container.hasAttribute('tabindex')) {
            this.#container.tabIndex = 0
        }
        // The diagram's pointer handlers may prevent default actions, including focusing
        shadowRoot.addEventListener('pointerdown', () => {
            this.#container?.focus({ preventScroll: true })
        }, { signal, capture: true })
        // Browsers don't always move focus out of an element when it's hidden (e.g. with
        // `display: none` when switching tabs), so also check the editor is visible.
        const visible = () => editorRoot.checkVisibility({ visibilityProperty: true })
        // The editor's overlays are within its root element (see utils/overlays.ts), but
        // they handle their keys themselves, as they did when they were in the document's
        // body: the context menu runs its items' shortcuts (see EditorContextMenu.vue), and
        // a dropdown is navigated with the keyboard. So their keys are not for the diagram
        // (otherwise a shortcut used while the context menu has the focus would act twice).
        editorRoot.addEventListener('keydown', (event: KeyboardEvent) => {
            if (visible() && !fromOverlay(event)) {
                this.#keyDownEvent(event)
            }
        }, { signal })
        editorRoot.addEventListener('keyup', (event: KeyboardEvent) => {
            if (visible() && !fromOverlay(event)) {
                this.#keyUpEvent(event)
            }
        }, { signal })

        // Add handlers for dropping components on the canvas
        this.#container.addEventListener('dragover', this.#appDragOverEvent.bind(this), { signal })
        this.#container.addEventListener('drop', this.#appDropEvent.bind(this), { signal })

        // Create a tooltip

        const { tippy } = useTippy(this.#container, {
            content: '',
            animation: 'none',
            duration: [0, 0],
            showOnCreate: false,
            hideOnClick: false,
            trigger: 'manual',
            arrow: true,
            followCursor: true,
            // Keep the tooltip within the editor's DOM (and so its root), not `document.body`
            appendTo: overlayContainerFor
        })
        if (tippy.value) {
            this.#tooltip = tippy
            this.#tooltipElement = this.#tooltip.value.popper
        }
        // Handle context menu events
        shadowRoot.addEventListener('contextmenu', (event) => {
            if (this.#readOnly) {
                event.preventDefault()
                return
            }
            const element = event.target as SVGGraphicsElement
            const clickedObject = this.#celldlDiagram!.objectById(getElementId(element))
            if (clickedObject && clickedObject === this.currentObject) {
                // This is to select the object that's had a right click
                this.setSelectedObject(clickedObject)
            }
            this.events.dispatchEvent(new CustomEvent('open-context-menu', {
                detail: {
                    event: event
                }
            }))
        }, { signal })
        this.events.addEventListener('context-menu-action', (event: Event) => {
            this.#processEditorAction((<CustomEvent>event).detail.action, (<CustomEvent>event).detail.operation)
        })
    }

    get componentLibraryPlugin() {
        return this.#componentLibraryPlugin
    }

    get celldlDiagram() {
        return this.#celldlDiagram
    }

    get status(): string {
        return this.#statusMsg ? this.#statusMsg.innerText : ''
    }
    set status(text: string) {
        this.showMessage(text)
    }

    get readOnly(): boolean {
        return this.#readOnly
    }
    set readOnly(readOnly: boolean) {
        this.#readOnly = readOnly
        if (readOnly) {
            this.#changeMode(EDITOR_MODE.Selecting)
        }
    }

    get undoRedo(): UndoRedo {
        return this.#undoRedo as UndoRedo
    }

    get windowSize(): [number, number] {
        if (this.#container) {
            return [this.#container.clientWidth, this.#container.clientHeight]
        }
        return [0, 0]
    }

    async editDiagram(celldlDiagram: CellDLDiagram) {
        if (this.#celldlDiagram !== null) {
            this.closeDiagram()
        }
        this.#celldlDiagram = celldlDiagram
        this.#editorFrame = celldlDiagram.context.editorFrame
        this.#undoRedo = celldlDiagram.context.undoRedo
        this.#svgDiagram = celldlDiagram.svgDiagram

        // Initialise alignment guides and grid
        celldlDiagram.context.editGuides.newDiagram(celldlDiagram, DEFAULT_VIEW_STATE)

        // Images without explicit dimensions have no size until they have been decoded
        // and `finishSetup()` needs element bounds
        await loadImages(this.#svgDiagram!)

        // Show the diagram in the editor's window
        if (this.#shadowRoot) {
            this.#shadowRoot.appendChild(this.#svgDiagram!)
        }

        // Allow for the diagram to render
        await vue.nextTick()

        // Rewriting metadata during diagram finishSetup might dirty
        this.#undoRedo.clean()

        // Finish setting up the diagram as we now have SVG elements
        celldlDiagram.finishSetup()

        // Enable pan/zoom and toolBars
        this.#panzoom!.enable(this.#svgDiagram!, celldlDiagram.context.editGuides)

        // Set initial mode
        this.#editorMode = DEFAULT_EDITOR_MODE
        this.#pathDrag.reset()
        this.currentObject = null
        this.pointerMoved = false
        this.#activeObjects.clear()
        this.selectionSet.clear()
    }

    closeDiagram() {
        if (this.#celldlDiagram !== null) {
            this.#editorFrame!.clear()
            this.#pathDrag.reset()
            //            this.#toolBar.enable(false)
            this.#panzoom!.disable()
            if (this.#shadowRoot) {
                this.#shadowRoot.removeChild(this.#svgDiagram as Node)
            }
            this.#svgDiagram = null
            this.#celldlDiagram = null
        }
    }

    resetObjectStates() {
        this.unsetSelectedObjects()
        this.#unsetActiveObjects()
    }

    #setDefaultCursor() {
        if (this.#editorMode === EDITOR_MODE.PathDrawing
         || this.#editorMode === EDITOR_MODE.DrawCompartment
         || this.#editorMode === EDITOR_MODE.DrawRegion) {
            this.#svgDiagram?.style.setProperty('cursor', 'crosshair')
        } else {
            this.#svgDiagram?.style.removeProperty('cursor')
        }
        if (this.#container) {
            this.#container.style.setProperty('cursor', 'default')
        }
    }

    /**
     * Let the host know we can undo edit actions.
     */
    canUndo(canUndo: boolean) {
        if (this.#editorStatus.canUndo !== canUndo) {
            this.#editorStatus.canUndo = canUndo
            this.#sendStatus()
        }
    }

    /**
     * Let the host know that the diagram has been modified.
     */
    diagramModified(modified: boolean) {
        if (this.#editorStatus.diagramModified !== modified) {
            this.#editorStatus.diagramModified = modified
            this.#sendStatus()
        }
    }

    /**
     * Let the host know that there are selected connections with bends.
     */
    haveBentConnections(bentConnections: boolean) {
        if (this.#editorStatus.haveBentConnections !== bentConnections) {
            this.#editorStatus.haveBentConnections = bentConnections
            this.#sendStatus()
        }
    }

    /**
     * Let the host know that there are selected components that can be aligned.
     */
    haveArrangeableComponents(arrangeable: boolean) {
        if (this.#editorStatus.haveArrangeableComponents !== arrangeable) {
            this.#editorStatus.haveArrangeableComponents = arrangeable
            this.#sendStatus()
        }
    }

    /**
     * Let the host know that there are selected components that can be distributed.
     */
    haveDistributableComponents(arrangeable: boolean) {
        if (this.#editorStatus.haveDistributableComponents !== arrangeable) {
            this.#editorStatus.haveDistributableComponents = arrangeable
            this.#sendStatus()
        }
    }

    /**
     * Let the host know that there are selected objects.
     */
    haveSelection(selected: boolean) {
        if (this.#editorStatus.haveSelection !== selected) {
            this.#editorStatus.haveSelection = selected
            this.#sendStatus()
        }
    }

    #sendStatus() {
        this.events.dispatchEvent(
            new CustomEvent('editor-status', {
                detail: {
                    status: {...this.#editorStatus}
                }
            })
        )
    }

    #changeMode(editorMode: EDITOR_MODE) {
        this.#editorMode = editorMode
        this.#setDefaultCursor()
        this.unsetSelectedObjects()
        this.#closeBoxMaker()
        if (this.#editorMode !== EDITOR_MODE.PathDrawing) {
            // Remove any partial path from editor frame...
            if (this.#pathMaker) {
                this.#pathMaker.close()
                this.#pathMaker = null
            }
        }
    }

    #toolBarEvent(event: Event) {
        const detail = (<CustomEvent>event).detail
        if (detail.type === 'state') {
            if (this.#panels.has(detail.source)) {
                this.#openPanel = this.#panels.get(detail.source)
            } else {
                this.#changeMode(EDITOR_MODE.Selecting)
            }
        }
    }

    async #panelEvent(event: Event) {
        const detail = (<CustomEvent>event).detail
        if (detail.source === this.#openPanel?.panelId) {
            if (this.#openPanel && this.selectionSet.size === 1) {
                const values = detail.value
                if (values.oldValue !== values.newValue) {
                    await this.#openPanel.updateObjectProperties(this.selectionSet.objects[0]!, detail.itemId, detail.value)
                    this.diagramModified(true)
                }
            }
        }
    }

    async #styleEvent(event: Event) {
        const detail = (<CustomEvent>event).detail
        if (detail.source === this.#openPanel?.panelId) {
            if (this.#openPanel && this.selectionSet.size === 1) {
                await this.#openPanel.updateObjectStyling(this.selectionSet.objects[0]!, detail.styling)
                this.diagramModified(true)
            }
        }
    }

    showMessage(msg: string, style: string = '') {
        if (this.#statusMsg) {
            this.#statusMsg.innerText = msg
            if (this.#statusStyle !== '') {
                this.#statusMsg.classList.remove(this.#statusStyle)
            }
            if (style !== '') {
                this.#statusMsg.classList.add(style)
                this.#statusStyle = style
            }
        }
    }

    #clearStatus() {
        this.status = ''
        if (this.#statusPos) {
            this.#statusPos.innerText = ''
        }
    }

    #showStatus(pos: PointLike|null, currentObject: CellDLObject|null=null) {
        if (pos === null) {
            this.status = ''
            if (this.#statusPos) {
                const text = this.#statusPos.innerText
                if (!text.startsWith('(')) {
                    if (text.includes('(')) {
                        const parts = text.split('(')
                        this.#statusPos.innerText = `(${parts.slice(1).join('(')}`
                    } else {
                        this.#statusPos.innerText = ''
                    }
                }
            }
        } else {
            const position = `(${round(pos.x, 1)}, ${round(pos.y, 1)})`
            if (currentObject === null) {
                currentObject = this.currentObject
            }
            if (currentObject) {
                let pluginText = this.#componentLibraryPlugin.statusText(currentObject)
                if (pluginText !== '') {
                    pluginText = ` (${pluginText})`
                }
                this.status = (currentObject.name ?? '') + pluginText
                if (this.#statusPos) {
                    this.#statusPos.innerText = `${currentObject.id} ${position}`
                }
            } else {
                this.status = ''
                if (this.#statusPos) {
                    this.#statusPos.innerText = position
                }
            }
        }
    }

    #cancelHover() {
        clearTimeout(this.#hoverTimer)
        this.#hoverTimer = undefined
    }

    #hideTooltip() {
        this.#cancelHover()
        if (this.#tooltip) {
            this.#tooltip.value.hide()
        }
    }

    showTooltip(msg: string, style: string = '', html: boolean = false) {
        if (msg === '') {
            this.#hideTooltip()
        } else if (this.#tooltip) {
            this.#tooltip.value.setProps({ allowHTML: html, maxWidth: html ? 640 : 350 })
            this.#tooltip.value.setContent(msg)
            this.#tooltip.value.show()
            if (this.#tooltipElement) {
                if (this.#tooltipStyle !== '') {
                    this.#tooltipElement.classList.remove(this.#tooltipStyle)
                    this.#tooltipStyle = ''
                }
                if (style !== '') {
                    const tooltipStyle = `tooltip-${style}`
                    this.#tooltipElement.classList.add(tooltipStyle)
                    this.#tooltipStyle = tooltipStyle
                }
            }
        }
    }

    #domToSvgCoords(domCoords: PointLike): DOMPoint {
        return this.#celldlDiagram!.domToSvgCoords(domCoords)
    }

    #highlightAssociatedObjects(object: CellDLObject, highlight: boolean) {
        for (const obj of this.#celldlDiagram!.associatedObjects(object)) {
            obj.highlight(highlight)
        }
    }

    #activateObject(object: CellDLObject, active: boolean) {
        object.activate(active)
        this.#highlightAssociatedObjects(object, active)
    }

    #setActiveObjects(activeObjects: CellDLObject[]) {
        for (const activeObject of activeObjects) {
            if (!this.#activeObjects.has(activeObject.id)) {
                activeObject.drawControlHandles()
                this.#activateObject(activeObject, true)
                this.#activeObjects.set(activeObject.id, activeObject)
            }
        }
    }

    #unsetActiveObjects() {
        for (const activeObject of this.#activeObjects.values()) {
            if (!activeObject.selected) {
                activeObject.clearControlHandles()
            }
            this.#activateObject(activeObject, false)
        }
        this.#activeObjects.clear()
        this.currentObject = null
    }

    // Used by selection box and diagram undo/redo code
    selectObject(selectedObject: CellDLObject, select: boolean=true) {
        if (select) {
            this.setSelectedObject(selectedObject)
        } else {
            this.#unsetSelectedObject(selectedObject)
        }
    }

    protected setSelectedObject(selectedObject: CellDLObject) {
        this.selectionSet.select(selectedObject)
    }

    #unsetSelectedObject(selectedObject: CellDLObject|null) {
        if (selectedObject) {
            this.selectionSet.unselect(selectedObject)
        }
    }

    protected unsetSelectedObjects() {
        for (const selectedObject of this.selectionSet.objects || []) {
            this.#unsetSelectedObject(selectedObject)
        }
    }

    #deleteSelectedObjects() {
        this.#unsetActiveObjects()
        this.selectionSet.deleteObjects()
        if (this.#boxMaker) {
            this.#boxMaker.close()
            this.#boxMaker = null
        }
        this.#showStatus(null)
    }

    #groupSelectedObjects() {
/* WIP
        if (this.#boxMaker) {
            this.#boxMaker.groupComponents()
            this.#closeBoxMaker()
        }
*/
    }

    setPropertiesPanelObject(celldlObject: CellDLObject|undefined) {
        for (const panel of this.#panels.values()) {
            panel.setObjectProperties(celldlObject)
        }
    }

    #componentTemplateDragEvent(_event: Event) {
        this.#dragging = true
    }

    #appDragOverEvent(event: DragEvent) {
        if (this.#dragging && event.dataTransfer) {
            event.preventDefault() // Needed to allow drop
            event.dataTransfer.dropEffect = 'copy'
        }
    }

    #componentTemplateSelectedEvent(event: Event) {
        // A component's template has been selected in a tool

        this.#changeMode(EDITOR_MODE.AddingComponent)
        this.#currentTemplateDetails = (<CustomEvent>event).detail
    }

    #connectionStyleEvent(event: Event) {
        // A connection style has been selected in a tool

        this.#changeMode(EDITOR_MODE.PathDrawing)
        this.#drawConnectionSettings.style = (<CustomEvent>event).detail.style
    }

    #celldlDrawingEvent(event: Event) {
        // A drawing tool has been selected

        const tool = (<CustomEvent>event).detail.tool
        if (tool === 'draw-closed-compartment') {
            this.#changeMode(EDITOR_MODE.DrawCompartment)
        } else if (tool === 'draw-background-region') {
            this.#changeMode(EDITOR_MODE.DrawRegion)
        }

    }

    protected addComponentTemplate(eventPosition: PointLike, details: TemplateEventDetails, dragged=false) {
        // Adjust position by offset at component selection
        const zoomScale = this.#panzoom?.scale || 1
        let topLeft = PointMath.subtract(eventPosition, PointMath.scalarScale(details.centre, zoomScale))
        if (dragged) {
            topLeft = topLeft.subtract(PointMath.scalarScale(details.offset, zoomScale))
        }
        const template = this.#componentLibraryPlugin.getObjectTemplateById(details.id)
        if (!template) {
            console.error(`Drop of unknown component template '${details.id}'`)
            return
        }
        const componentGroup = this.#editorFrame!.addSvgElementFromTemplate(template, this.#domToSvgCoords(topLeft))
        const celldlObject = this.#celldlDiagram!.addConnectedObject(componentGroup, template)
        this.#unsetActiveObjects()
        if (celldlObject) {
            // Select newly added object
            this.unsetSelectedObjects()
            this.setSelectedObject(celldlObject)
            this.#showStatus(celldlObject.celldlSvgElement?.centroid as Point, celldlObject)
        }
    }

    #addCompartmentRegion(isRegion?: boolean) {
        if (this.#boxMaker) {
            const celldlObject = this.#boxMaker.makeCompartmentRegion(isRegion)
            this.#unsetActiveObjects()
            if (celldlObject) {
                // Select newly added object
                this.unsetSelectedObjects()
                this.setSelectedObject(celldlObject)
                this.#showStatus(celldlObject.celldlSvgElement?.centroid as Point, celldlObject)
            }
        }
    }

    #appDropEvent(event: DragEvent) {
        this.#dragging = false
        event.preventDefault();
        if (event.dataTransfer) {
            const itemList = event.dataTransfer!.items
            for (let index = 0; index < itemList.length; ++index) {
                const item = itemList[index]!
                if (item.kind === "string" && item.type.match("^text/plain")) {
                    item.getAsString((s: string) => {
                        this.addComponentTemplate(event, JSON.parse(s), true)
                    })
                }
            }
        }
    }

    #objectClickEvent(event: Event) {
        if (this.#editorMode === EDITOR_MODE.Selecting) {
            const detail = (<CustomEvent>event).detail
            const clickedObject: CellDLObject = detail.clickedObject
            this.#selectionClickEvent(detail.event, clickedObject.svgElement!, clickedObject)
        }
    }

    addPointerEventHandler(handlerId: string, handler: PointerEventHandler) {
        this.#pointerEventHandlers.set(handlerId, handler)
    }

    removePointerEventHandler(handlerId: string) {
        if (this.#pointerEventHandlers.has(handlerId)) {
            this.#pointerEventHandlers.delete(handlerId)
        }
    }

    #handlePointerEvents(event: PointerEvent|MouseEvent): boolean {
        for (const handler of this.#pointerEventHandlers.values()) {
            if (handler(event.type, event.target as SVGGraphicsElement, this.#domToSvgCoords(event))) {
                return true
            }
        }
        return false
    }

    #pointerClickEvent(event: MouseEvent) {
        if (this.#handlePointerEvents(event) || this.#pathDrag.click(event)) {
            return
        }
        const element = event.target as SVGGraphicsElement
        if (
            this.#celldlDiagram === null ||
            !this.#svgDiagram?.contains(element) ||
            // clickTolerance = 1px ? to set pointerMoved?
            (this.pointerMoved && Date.now() - this.#pointerDownTime > MAX_POINTER_CLICK_TIME)
        ) {
            return
        }
        const clickedObject = this.#celldlDiagram.objectById(getElementId(element))
        if (this.#editorMode === EDITOR_MODE.AddingComponent && clickedObject === null) {
            if (this.#currentTemplateDetails) {
                this.addComponentTemplate(event, this.#currentTemplateDetails)
            }
        } else if (this.#editorMode === EDITOR_MODE.PathDrawing) {
            if (this.#pathMaker) {
                if (this.currentObject === null) {
                    const svgPoint = this.#domToSvgCoords(event)
                    this.#pathMaker.addPoint(svgPoint, event.shiftKey)
                }
            } else if (clickedObject === null || clickedObject.isConnection) {
                this.#selectionClickEvent(event, element, clickedObject)
            }
        } else if (this.#editorMode === EDITOR_MODE.Selecting) {
            if (clickedObject) {
                this.events.dispatchEvent(new CustomEvent('diagram-click', { detail: { id: clickedObject.id } }))
            }
            this.#selectionClickEvent(event, element, clickedObject)
        }
    }

    #selectionClickEvent(event: MouseEvent, _element: SVGGraphicsElement, clickedObject: CellDLObject|null) {
        if (clickedObject === null
         || !(event.metaKey || event.shiftKey)
         || !this.selectionSet.firstMoveableObject
         || !clickedObject.isMoveable
        ) {
            // Forget all selected objects
            this.selectionSet.clear(!event.shiftKey)
        }
        // Select when active object is clicked
        if (clickedObject && clickedObject === this.currentObject) {
            if (event.metaKey || event.shiftKey) {
                if (clickedObject.selected) {
                    this.#unsetSelectedObject(clickedObject)
                } else {
                    this.setSelectedObject(clickedObject)
                }
            } else {
                this.setSelectedObject(clickedObject)
            }
        }
    }

    #pointerDoubleClickEvent(event: MouseEvent) {
        if (this.#editorMode === EDITOR_MODE.PathDrawing) {
            if (this.#pathMaker) {
                if (this.currentObject === null) {
                    this.#pathMaker.finishPartialPath(this.#celldlDiagram!, event.shiftKey)
                    this.#pathMaker = null
                }
            } else {
                this.#nextPathNode = PathMaker.startPartialPath(this.#domToSvgCoords(event), this.#celldlDiagram!)
                if (this.#nextPathNode != null) {
                    const settings = this.#drawConnectionSettings // settings.type is to come from object's domain...
                    this.#pathMaker = new PathMaker(this.#celldlDiagram!.context, this.#nextPathNode, settings.style)
                }
            }
        }
    }

    #notDiagramElement(element: SVGGraphicsElement) {
        return (
            element === this.#svgDiagram ||
            element.id === SVG_PANEL_ID ||
            element.classList.contains(EDITOR_GRID_CLASS) ||
            !this.#svgDiagram?.contains(element)
        )
    }

    #pointerOverEvent(event: PointerEvent) {
        if (this.#celldlDiagram === null || this.#handlePointerEvents(event) || this.#pathDrag.pointerOver(event)) {
            return
        }
        const element = event.target as SVGGraphicsElement
        const currentObject = this.#celldlDiagram.objectById(getElementId(element))
        if (this.moving) {
            // A move finishes with pointer up
            return
        } else if (this.#notDiagramElement(element)) {
            this.#hideTooltip()
            if (this.currentObject && currentObject !== this.currentObject) {
                this.#unsetActiveObjects()
            }
            return
        } else if (this.#boxMaker?.pointerEvent(event, this.#domToSvgCoords(event))) {
            return
        }

        if (this.#editorMode === EDITOR_MODE.PathDrawing) {
            if (
                this.currentObject &&
                currentObject !== this.currentObject &&
                (currentObject !== null || (this.#pathMaker && element !== this.#pathMaker.currentSvgPath))
            ) {
                this.#unsetActiveObjects()
            }
            if (currentObject) {
                element.style.removeProperty('cursor')
                this.currentObject = currentObject
                // Set object active regardless of whether it's valid for the path
                if (this.#pathMaker === null) {
                    const nodeOrAlert = PathMaker.validStartObject(currentObject)
                    if (nodeOrAlert.alert) {
                        this.showTooltip(nodeOrAlert.alert, 'error')
                    }
                    this.#nextPathNode = nodeOrAlert.node ?? null
                } else {
                    this.#nextPathNode = this.#pathMaker.validPathNode(currentObject)
                }
                if (this.#nextPathNode) {
                    this.#setActiveObjects([currentObject])
                }
            }
        } else if (this.#editorMode === EDITOR_MODE.DrawCompartment
                || this.#editorMode === EDITOR_MODE.DrawRegion) {
            if (currentObject) {
                element.style.removeProperty('cursor')
            }
        } else {
            if (!currentObject || !this.#activeObjects.has(currentObject.id)) {
                this.#unsetActiveObjects()
            }
            if (currentObject) {
                if (this.selectionSet.has(currentObject)) {
                    this.#setActiveObjects(this.selectionSet.objects)
                } else {
                    this.#setActiveObjects([currentObject])
                }
                if (!this.#readOnly) {
                    currentObject.initialiseMove(element)  // will set moveable
                }
                this.currentObject = currentObject
                this.#hideTooltip()
                this.#hoverTimer = setTimeout(() => {
                    const hover = this.#componentLibraryPlugin.hoverHtml(currentObject)
                    if (hover !== '') {
                        this.showTooltip(hover, '', true)
                    }
                }, HOVER_TOOLTIP_DELAY)
            }
        }
    }

    #pointerOutEvent(event: PointerEvent) {
        this.#cancelHover()
        if (this.#handlePointerEvents(event)) {
            return
        }
        const element = event.target as SVGGraphicsElement
        if (
            element === this.#svgDiagram ||
            element.classList.contains(EDITOR_GRID_CLASS) ||
            !this.#svgDiagram?.contains(element)
        ) {
            if (this.currentObject && !this.moving) {
                this.currentObject.finaliseMove()
                this.#unsetActiveObjects()
            }
        } else if (this.#editorMode === EDITOR_MODE.PathDrawing) {
            if (this.#pathMaker === null) {
                this.#unsetActiveObjects()
            }
        }
    }

    #pointerDownEvent(event: PointerEvent) {
        this.#hideTooltip()
        if (this.#handlePointerEvents(event)) {
            return
        } else if (this.#pathDrag.pointerDown(event)) {
            this.#hideTooltip()
            return
        }
        this.pointerMoved = false
        this.#pointerDownTime = Date.now()
        const element = event.target as SVGGraphicsElement
        if (event.button === 2
         || (!event.shiftKey
          && this.#editorMode !== EDITOR_MODE.DrawCompartment
          && this.#editorMode !== EDITOR_MODE.DrawRegion
          && this.#notDiagramElement(element))) {
            this.#svgDiagram?.style.removeProperty('cursor')
            this.#container?.style.setProperty('cursor', 'grab')
            this.#panzoom!.pointerDown(event)
            this.#panning = true
            return
        }
        const svgPoint = this.#domToSvgCoords(event)
        if (this.#editorMode === EDITOR_MODE.PathDrawing) {
            if (this.currentObject && this.#nextPathNode) {
                if (this.#pathMaker === null) {
                    const settings = this.#drawConnectionSettings // settings.type is to come from object's domain...
                    this.#pathMaker = new PathMaker(this.#celldlDiagram!.context, this.#nextPathNode, settings.style)
                } else if (!this.#pathMaker.empty) {
                    if (this.currentObject.isConduit) {
                        this.#pathMaker.addIntermediate(this.#nextPathNode, event.shiftKey)
                    } else {
                        this.#pathMaker.finishPath(this.#nextPathNode, this.#celldlDiagram!, event.shiftKey)
                        this.#pathMaker = null
                    }
                }
            }
        } else if (this.currentObject?.moveInitialised) {
            // EDITOR_MODE.Selecting or EDITOR_MODE.AddingComponent
            this.#moveSelection = !this.currentObject?.isConnection && this.selectionSet.has(this.currentObject)
            if (this.#moveSelection) {
                // Moving a set of selected components
                this.#moveUndoState = this.#undoRedo!.setMoveUndoState(this.currentObject, svgPoint, this.selectionSet)
                this.selectionSet.startMove(svgPoint, this.currentObject)
            } else {
                // Either moving a control point or an active component
                this.#moveUndoState = this.#undoRedo!.setMoveUndoState(this.currentObject, svgPoint)
                this.currentObject.startMove(svgPoint)
            }
            this.moving = true
            this.moved = false
        } else if (this.#editorMode === EDITOR_MODE.Selecting) {
            if (this.#boxMaker) {
                this.#boxMaker.pointerEvent(event, svgPoint)
            } else if (event.shiftKey) {
                this.unsetSelectedObjects()
                this.#boxMaker = new BoxMaker(this, svgPoint)
                this.#boxMaking = true
            } else if (this.currentObject?.isConnection && !this.#readOnly) {
                // Check if a linear path and if so, insert a control point and initialise moving it
                this.#moveUndoState = this.#undoRedo!.setMoveUndoState(this.currentObject, svgPoint)
                const controlElement = this.currentObject.addControlHandle(svgPoint)
                if (controlElement) {
                    this.currentObject.initialiseMove(controlElement)
                    // this.#activateObject(this.currentObject, true) // should already be active, incl. new handle
                    this.currentObject.startMove(svgPoint)
                    this.moving = true
                    this.moved = false
                }
            }
        } else if (this.#editorMode === EDITOR_MODE.DrawCompartment
                || this.#editorMode === EDITOR_MODE.DrawRegion) {
            if (this.#boxMaker) {
                this.#boxMaker.pointerEvent(event, svgPoint)
            } else {
                this.unsetSelectedObjects()
                this.#boxMaker = new BoxMaker(this, svgPoint, this.#editorMode === EDITOR_MODE.DrawCompartment)
                this.#boxMaking = true
            }
        }
    }

    #pointerMoveEvent(event: PointerEvent) {
        if (this.#handlePointerEvents(event) || this.#pathDrag.pointerMove(event)) {
            return
        }
        if (this.#panning) {
            this.pointerMoved = this.#panzoom!.pointerMove(event) || this.pointerMoved
            return
        }
        this.pointerMoved = true
        const svgPoint = this.#domToSvgCoords(event)
        this.#showStatus(svgPoint)
        if (this.#editorMode === EDITOR_MODE.PathDrawing) {
            if (this.#pathMaker) {
                this.#pathMaker.drawTo(svgPoint, event.shiftKey)
            }
        } else if (this.currentObject && this.moving) {
            // EDITOR_MODE.Selecting or EDITOR_MODE.AddingComponent
            if (this.#moveSelection) {
                this.selectionSet.move(svgPoint)
            } else {
                this.currentObject.move(svgPoint)
                this.#celldlDiagram?.objectMoved(this.currentObject)
            }
            this.moved = true
            if (this.#boxMaker) {
                this.#boxMaker.updateSelectedObjects()
            }
        } else if (this.#editorMode === EDITOR_MODE.Selecting
                || this.#editorMode === EDITOR_MODE.DrawCompartment
                || this.#editorMode === EDITOR_MODE.DrawRegion) {
            if (this.#boxMaker) {
                this.#boxMaker.pointerEvent(event, svgPoint)
            }
        }
    }

    #pointerUpEvent(event: PointerEvent) {
        if (this.#celldlDiagram === null || this.#handlePointerEvents(event) || this.#pathDrag.pointerUp(event)) {
            return
        }
        const svgPoint = this.#domToSvgCoords(event)
        if (this.#panning) {
            this.#panzoom!.pointerUp(event)
            this.#panning = false
            this.#setDefaultCursor()
            if (
                !this.pointerMoved &&
                !this.#boxMaking &&
// WIP                !this.#contextMenu.isOpen &&
                this.#boxMaker &&
                !this.#boxMaker.pointInside(svgPoint)
            ) {
                this.#closeBoxMaker()
            }
            return
        }
        if (this.#editorMode !== EDITOR_MODE.PathDrawing) {
            if (this.currentObject && this.moving) {
                this.moving = false
                if (this.moved) {
                    this.#moveUndoState?.endMove(svgPoint)
                    if (this.#moveSelection) {
                        this.selectionSet.endMove()
                    } else {
                        this.currentObject.endMove()
                        this.currentObject.finaliseMove()
                    }
                } else if (this.#moveUndoState) {
                    this.#undoRedo!.resetActiveUndoState()
                    this.#moveUndoState.reposition('backwards')
                    this.#moveUndoState = null
                }
            } else if (this.#editorMode === EDITOR_MODE.Selecting
                    || this.#editorMode === EDITOR_MODE.DrawCompartment
                    || this.#editorMode === EDITOR_MODE.DrawRegion) {
                if (this.#boxMaker) {
                    if (this.#editorMode === EDITOR_MODE.DrawCompartment
                     || this.#editorMode === EDITOR_MODE.DrawRegion) {
                        this.#boxMaker.pointerEvent(event, svgPoint)
                        this.#addCompartmentRegion(this.#editorMode === EDITOR_MODE.DrawRegion)
                        this.#closeBoxMaker(true)
                    } else {
                        this.#boxMaker.pointerEvent(event, svgPoint)
                        this.#closeBoxMaker(false)  // Keep selected objects selected
                    }
                }
                this.#boxMaking = false
            }
        }
    }

    #closeBoxMaker(clearSelected: boolean=true) {
        if (this.#boxMaker) {
            this.#boxMaker.close(clearSelected)
            this.#boxMaker = null
        }
    }

    /**
     * Release everything `mount()` set up, so that the editor and its diagram can be
     * garbage collected. Called when the editor's component is unmounted.
     */
    destroy() {
        this.#listeners?.abort()
        this.#listeners = null
        this.#panzoom?.destroy()
        this.#panzoom = null
        this.#cancelHover()
        this.#tooltip?.value?.destroy()
        this.#tooltip = undefined
        this.#tooltipElement = undefined
        this.#closeBoxMaker(false)
        this.#pathMaker?.close()
        this.#pathMaker = null
        this.#shadowHost?.remove()
        this.#shadowHost = null
        this.#shadowRoot = null
        this.#celldlDiagram = null
        this.#svgDiagram = null
        this.#container = null
        this.#statusMsg = null
        this.#statusPos = null
    }

    #processEditorAction(action: EDITOR_ACTION, operation?: string) {
        if        (action === EDITOR_ACTION.COPY) {
//          this.#copySelectedObjectsToClipboard()          // WIP
        } else if (action === EDITOR_ACTION.CUT) {
//          this.#cutSelectedObjectsToClipboard()           // WIP
        } else if (action === EDITOR_ACTION.DELETE) {
            this.#deleteSelectedObjects()
        } else if (action === EDITOR_ACTION.DUPLICATE) {
//          this.#duplicateSelectedObjects()                // WIP
        } else if (action === EDITOR_ACTION.INSPECT) {
//          this.#showSelectedObjectInfo()                  // WIP
        } else if (action === EDITOR_ACTION.GROUP) {
            this.#groupSelectedObjects()
        } else if (action === EDITOR_ACTION.PASTE) {
//          this.#pasteSelectedObjectsFromClipboard()       // WIP
        } else if (action === EDITOR_ACTION.REDO) {
            this.#undoRedo?.redo(this.#celldlDiagram!)
        } else if (action === EDITOR_ACTION.UNDO) {
            this.#undoRedo?.undo(this.#celldlDiagram!)
        } else if (action === EDITOR_ACTION.UNGROUP) {
//          this.#ungroupSelectedObject()                   // WIP
        } else if (action === EDITOR_ACTION.ALIGN_COMPONENTS
                || action === EDITOR_ACTION.DISTRIBUTE_COMPONENTS) {
            this.#arrangeComponents(operation as COMPONENT_ARRANGEMENT)
        } else if (action === EDITOR_ACTION.STRAIGHTEN_PATH) {
            this.#straightenPaths()
        }
    }

    #keyDownEvent(event: KeyboardEvent) {
        // Keys typed into a field (e.g. in a panel) are for that field, not the diagram
        if (this.#readOnly || fromEditableElement(event)) {
            return
        }
        if (event.key === 'Escape' && this.#pathDrag.cancel()) {
            return
        } else if (this.#pathMaker) {
            if (event.key === 'Escape' || event.key === 'Backspace' || event.key === 'Delete') {
                // Remove any partial path
                this.#pathMaker.close()
                this.#pathMaker = null
            }
        } else {
            // Prevent any default browser action (e.g. navigating back)
            event.preventDefault()
            const action = keycodeToEditorAction.get(keyName(event))
            if (action) {
                this.#processEditorAction(action)
            }
        }
    }

    #keyUpEvent(event: KeyboardEvent) {
        if (event.key === 'Shift') {
            this.#setDefaultCursor()
        }
    }

    //==========================================================================

    /**
     * Align or distribute the selected components, as one undoable step. Paths
     * between them are straightened, and squared up when nearly horizontal or
     * vertical; straight paths with one end among them are redrawn between centres.
     */
    #arrangeComponents(op: COMPONENT_ARRANGEMENT): boolean {
        if (this.#celldlDiagram === null || this.moving || this.#pathMaker !== null) {
            return false
        }
        const components = this.selectionSet.arrangeableComponents
        if (components.length < minimumComponentsForArranging(op)) {
            return false
        }
        const bounds = components.map(component => {
            const svgElement = component.celldlSvgElement!
            const { left, top, right, bottom } = svgElement.svgBounds()
            return { left, top, right, bottom, centre: svgElement.centroid }
        })
        // Don't rearrange if components would stack on top of each other...
        // e.g. left then middle
        const arrangedCentres = arrangedComponentCentres(bounds, op)
        const { within, leaving } = arrangedPaths(components)
        const undoState = this.#undoRedo!.setArrangeUndoState(components)
        let changed = false
        components.forEach((component, index) => {
            const centroid = bounds[index]!.centre
            const target = arrangedCentres[index]!
            if (!centroid.equals(target)) {
                component.reposition(centroid, target, { noAlign: true })
                changed = true
            }
        })
        // Once every end is where it goes
        for (const connection of within) {
            changed = connection.svgConnection.straighten(SQUARE_UP_TOLERANCE) || changed
        }
        for (const connection of leaving) {
            if (!connection.svgConnection.hasControlPoints) {
                changed = connection.svgConnection.straighten() || changed
            }
        }
        return this.#endArranging(undoState, changed)
    }

    /**
     * Remove the bends of the selected paths and of the paths between selected
     * components, as one undoable step.
     */
    #straightenPaths(): boolean {
        if (this.#celldlDiagram === null || this.moving || this.#pathMaker !== null) {
            return false
        }
        const connections = this.selectionSet.bentConnections
        if (connections.length === 0) {
            return false
        }
        const ends = [...new Set(connections.flatMap(connection => connection.connectedObjects))]
        const undoState = this.#undoRedo!.setArrangeUndoState(ends)
        let changed = false
        for (const connection of connections) {
            changed = connection.svgConnection.straighten() || changed
        }
        if (changed) {
            this.haveBentConnections(false)
        }
        return this.#endArranging(undoState, changed)
    }

    #endArranging(undoState: ArrangeUndoState, changed: boolean): boolean {
        if (changed) {
            undoState.endArrange()
            this.diagramModified(true)
        } else {
            this.#undoRedo!.resetActiveUndoState()
        }
        return changed
    }

//==============================================================================

    /* WIP
    #showSelectedObjectInfo() {
        if (this.#selectedObject) {
            //console.log('INFO:', this.#selectedObject.asString())
        }
    } */
}

//==============================================================================
//==============================================================================
