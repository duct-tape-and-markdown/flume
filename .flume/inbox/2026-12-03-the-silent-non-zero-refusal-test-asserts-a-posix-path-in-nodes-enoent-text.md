# The silent non-zero refusal's test asserts a posix path in Node's ENOENT text

Trunk's windows lane is red at ebe7a4432 (CI run 47041438486, job `windows`),
on exactly one case:

`tests/harnessRunner.test.ts` > the script runner > "a declared command asked
about no name that exits non-zero reporting nothing is refused"
(shipped by a5b397f7, A-VALIDATOR-THAT-REPORTED-NOTHING-IS-NOT-A-GREEN-BASE-RUN).

The refusal itself behaves on win32: the received message carries the child's
stderr, which is the point of the case. The assertion fails because it expects
the literal `checks/widget.checks` (lines ~2085 and ~2101). The stderr is
Node's ENOENT message, which spells the path in the host's separator:

    Error: ENOENT: no such file or directory, open
    'C:\Users\runneradmin\AppData\Local\Temp\flume-script-runner-bare-V8jqt4\checks\widget.checks'

So the case asserts on a host-spelled path, the repo-relative-path-through-the-host's-separator
shape the sweep's lenses name. The linux lane passes at the same sha. Test-only: no
runner code changes. Assert on a separator-free part (`widget.checks`), or
fold the separator before comparing.
