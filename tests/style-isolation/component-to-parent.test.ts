/******************************************************************************

Component → parent: the component's styles must not affect its host.

For each host, placement, and theme, a snapshot of the host's own elements (and of
the document, and of the host's Vue app) is taken before and after the component is
mounted. Each part of the two snapshots (see `SNAPSHOT_CHECKS`) must be the same.

Leaks that are known, but not yet fixed, are listed in `known-leaks.ts`: their
tests are expected to fail. Once a leak is fixed, its test passes, and so fails as
an expected failure, until the leak is removed from `known-leaks.ts`.

******************************************************************************/

import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { server } from 'vitest/browser'

import { getHost, HOSTS } from './hosts'
import { knownLeak } from './known-leaks'
import {
    type MountedComponent,
    mountInHost,
    PLACEMENTS,
    SNAPSHOT_CHECKS,
    type Snapshot,
    type SnapshotCheck,
    snapshotDifferences,
    snapshotPart,
    THEMES
} from './helpers'

//==============================================================================

// Hosts that use PrimeVue come last: their PrimeVue leaves its styles in the document's
// head, where they would be taken for the component's in the hosts that follow

const hostNames = [...HOSTS].sort((a, b) => Number(a.usesPrimeVue ?? false) - Number(b.usesPrimeVue ?? false))
                            .map(host => host.name)

// Whether the built library is tested, rather than the component's source (see vitest.config.ts)

declare const __CELLDL_TEST_DIST__: boolean

// When the component's source is tested, the component uses the same PrimeVue modules as
// the test page (see src/editorElement.ts). PrimeVue then writes the base styles of the
// component's PrimeVue components into the document's head, as it does in an application
// that is built with the component's source, so these checks can't be made

const SOURCE_BUILD_UNCHECKED: SnapshotCheck[] = ['element styles', 'head styles']

describe.each(hostNames)('host: %s', (hostName) => {
    describe.each(PLACEMENTS)('placement: %s', (placement) => {
        describe.each(THEMES)('theme: %s', (theme) => {
            let mounted: MountedComponent
            let after: Snapshot

            beforeAll(async () => {
                mounted = await mountInHost(hostName, { theme, placement })
                await mounted.openDiagram()
                after = mounted.probe()
            })

            afterAll(() => mounted?.unmount())

            for (const check of Object.keys(SNAPSHOT_CHECKS) as SnapshotCheck[]) {
                if (!__CELLDL_TEST_DIST__ && SOURCE_BUILD_UNCHECKED.includes(check)) {
                    test.skip(`${check} (the component's source shares PrimeVue with the page)`)
                    continue
                }
                if (check === 'head styles' && getHost(hostName).usesPrimeVue) {
                    // The host's own PrimeVue writes its styles into the document's head
                    // while the component is mounted
                    test.skip(`${check} (the host uses PrimeVue)`)
                    continue
                }
                const leak = knownLeak(check, { host: hostName, placement, theme, browser: server.browser })
                const runTest = leak ? test.fails : test
                runTest(leak ? `${check} (known leak: ${leak})` : check, () => {
                    const differences = snapshotDifferences(snapshotPart(mounted.before, check),
                                                            snapshotPart(after, check))
                    expect(differences, `${SNAPSHOT_CHECKS[check]}:\n    ${differences.join('\n    ')}\n`).toEqual([])
                })
            }
        })
    })
})

//==============================================================================
//==============================================================================
