#!/bin/sh

# Run the style isolation tests (see tests/style-isolation/README.md).
#
# The component's screenshots in each host are compared with those of the reference
# host. So the reference host's screenshots are recorded first, from the code that is
# being tested, and then all the tests are run. Any arguments are passed to Vitest.
#
# The built library is tested, so it is built first. With `CELLDL_TEST_SOURCE=1` the
# library's source is tested instead (see vitest.config.ts).
#
# With `CELLDL_TEST_KEEP_REFERENCES=1` the reference screenshots aren't recorded, i.e.
# the ones in tests/style-isolation/__screenshots__ are used (e.g. ones recorded from
# another version of the component, to compare this version with it).

set -e

./scripts/install-bgrdf.sh

if [ -z "$CELLDL_TEST_SOURCE" ]; then
    echo "Building the library..."

    vite build --config vite.lib.config.ts
fi

if [ -z "$CELLDL_TEST_KEEP_REFERENCES" ]; then
    # Only record the screenshots of the browsers that are tested (`--project`). Other
    # arguments (e.g. a test name) must not change which screenshots are recorded.

    projects=""
    previous=""
    for argument in "$@"; do
        case "$argument" in
            --project=*) projects="$projects $argument" ;;
        esac
        if [ "$previous" = "--project" ]; then
            projects="$projects --project $argument"
        fi
        previous="$argument"
    done

    echo "Recording the reference host's screenshots..."

    # shellcheck disable=SC2086
    vitest run --update $projects tests/style-isolation/parent-to-component.test.ts -t 'tailwind-primevue.*document'
fi

vitest run "$@"
