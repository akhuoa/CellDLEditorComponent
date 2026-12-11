//==============================================================================

import { initialise as initialiseRdf } from '@celldl/rdf'
import { defineAsyncComponent, defineComponent, h, onBeforeUnmount, shallowRef } from 'vue'

import type { EditorElement } from '#root/editorElement'

import type WrappedEditor from './WrappedEditor.vue'

//==============================================================================

// The editor is a wrapper around a custom element, which renders the editor in a
// shadow root (see editorElement.ts). The wrapper has the editor's props and events,
// which it gets from the editor's component, so there is no list of them to maintain:
//  - props are passed to the element as DOM properties, since they aren't strings; and
//  - the element emits its events as custom events, whose detail is the array of
//    emitted arguments, which are re-emitted as Vue events.

// Initialise the RDF store backend before the editor is imported

const EditorComponent = defineAsyncComponent(async () => {
    await initialiseRdf()

    const {
        EDITOR_ELEMENT_TAG,
        EDITOR_EVENTS,
        EDITOR_PROP_NAMES,
        EDITOR_PROPS,
        ensureEditorElement
    } = await import('#root/editorElement')

    ensureEditorElement()

    // The name of the prop that listens to an event (e.g. `onEditor-data` for `editor-data`)
    const listenerName = (event: string) => `on${event.charAt(0).toUpperCase()}${event.slice(1)}`

    return defineComponent({
        name: 'CellDLEditor',
        props: EDITOR_PROPS,
        emits: EDITOR_EVENTS,
        setup(props, { emit }) {
            const element = shallowRef<EditorElement|null>(null)

            // The element stays mounted while it is detached, so we unmount it
            onBeforeUnmount(() => element.value?.unmountEditor())

            // The listeners don't depend on the props, so they are only created once
            const listeners: Record<string, (event: CustomEvent<unknown[]>) => void> = {}
            for (const event of EDITOR_EVENTS) {
                listeners[listenerName(event)] = (customEvent) => emit(event, ...customEvent.detail)
            }

            return () => {
                const elementProps: Record<string, unknown> = { ref: element, ...listeners }
                for (const name of EDITOR_PROP_NAMES) {
                    // (The leading `.` sets a DOM property, rather than an attribute)
                    elementProps[`.${name}`] = (props as Record<string, unknown>)[name]
                }
                return h(EDITOR_ELEMENT_TAG, elementProps)
            }
        }
    }) as unknown as typeof WrappedEditor
})

export default EditorComponent

//==============================================================================
