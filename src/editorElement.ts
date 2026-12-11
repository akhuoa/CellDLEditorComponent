/******************************************************************************

CellDL Editor

Copyright (c) 2022 - 2026 David Brooks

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

import { defaultOptions as primeVueDefaultOptions } from 'primevue/config'
import * as vue from 'vue'
import vueTippy from 'vue-tippy'

import { styles as primeVueStyles } from 'virtual:celldl-editor-primevue-css'

import '#root/assets/iconFont'
import WrappedEditor from '#root/components/WrappedEditor.vue'

//==============================================================================

// The editor (see components/EditorComponent.ts) is a wrapper around a custom
// element, which renders the editor in a shadow root. So a host's styles don't
// affect the editor, and the editor's styles don't affect its host. A custom
// element also has its own Vue app, so the editor has its own PrimeVue (with its
// own theme) and vue-tippy, and installs nothing into the host's Vue app.
//
// This is the same approach as OpenCOR's (its src/element.ts).
//
// The element's name is an implementation detail: a host uses the `CellDLEditor`
// component, not the element.

export const EDITOR_ELEMENT_TAG = 'celldl-editor-element'

//==============================================================================

// Tell PrimeVue not to write its styles into the document's head. PrimeVue writes
// two kinds of styles: its theme's, which are disabled by using no theme (see
// `configureApp()` below), and its style modules' (e.g. its components' base styles),
// which are disabled by removing their CSS, since PrimeVue doesn't write empty
// styles. The styles are generated at build time, and are put into the editor's
// shadow root (see scripts/primevue.css.plugin.ts and WrappedEditor.vue).
//
// This is only done when the editor has its own copy of PrimeVue, i.e. in the library,
// which bundles PrimeVue (see vite.lib.config.ts). When the editor is built from its
// source as part of an application (e.g. the app in `app/`), it uses the same PrimeVue
// modules as the application. The style modules are then the application's too, so
// they are left alone, and PrimeVue writes the base styles of the editor's components
// into the document's head, where an application that uses PrimeVue has them anyway.

if (__CELLDL_EDITOR_OWN_PRIMEVUE__) {
    for (const primeVueStyle of primeVueStyles) {
        primeVueStyle.css = undefined
    }
}

//==============================================================================

const VueEditorElement = vue.defineCustomElement(WrappedEditor, {
    shadowRoot: true,
    configureApp: (app: vue.App) => {
        // PrimeVue's plugin isn't installed (with `app.use()`). Installing it changes
        // state that PrimeVue keeps for all the Vue apps that use the same PrimeVue
        // modules: it stops the theme watchers of the app that installed it before, and
        // it sets the theme that PrimeVue's style modules use. That would break the
        // theme of an application that is built with the editor's source (see above).
        // The editor's PrimeVue components only need the plugin's configuration, with
        // no theme, so that is what they are given.

        const globalProperties = app.config.globalProperties as Record<string, unknown>
        globalProperties.$primevue = {
            config: vue.reactive({ ...primeVueDefaultOptions, theme: 'none' })
        }

        app.use(vueTippy)
    }
})

// A Vue custom element unmounts its component when it is removed from the document,
// and mounts a new one if it is then put back. But a host may detach the editor for a
// while (e.g. OpenCOR shows it in a view that is kept alive, with `<KeepAlive>`), and
// the editor must keep its diagram, as it did when it was a plain Vue component. So
// the editor is only unmounted when its wrapper component is (see EditorComponent.ts).

export class EditorElement extends VueEditorElement {
    override disconnectedCallback() {
        // Stay mounted (see above)
    }

    /**
     * Unmount the editor. The element can't be used afterwards.
     */
    unmountEditor() {
        super.disconnectedCallback()
    }
}

//==============================================================================

// The editor's props and events, as the editor's component declares them. The `CellDLEditor`
// wrapper (see components/EditorComponent.ts) is built from these, so that a prop or an event
// that is added to the editor is passed through by the wrapper without it having to be changed.

type EditorOptions = {
    props?: vue.ComponentPropsOptions
    emits?: string[]|Record<string, unknown>
}

const editorOptions = WrappedEditor as unknown as EditorOptions

export const EDITOR_PROPS: vue.ComponentPropsOptions = editorOptions.props ?? {}

export const EDITOR_PROP_NAMES: string[] = Array.isArray(EDITOR_PROPS) ? EDITOR_PROPS : Object.keys(EDITOR_PROPS)

export const EDITOR_EVENTS: string[] = Array.isArray(editorOptions.emits)
    ? editorOptions.emits
    : Object.keys(editorOptions.emits ?? {})

//==============================================================================

export function ensureEditorElement() {
    if (!customElements.get(EDITOR_ELEMENT_TAG)) {
        customElements.define(EDITOR_ELEMENT_TAG, EditorElement)
    }
}

//==============================================================================
//==============================================================================
