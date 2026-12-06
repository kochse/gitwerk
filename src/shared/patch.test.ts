import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildHunkPatch, itemIds, parsePatch } from './patch.ts'

const diff = `diff --git a/a.txt b/a.txt
index 1..2 100644
--- a/a.txt
+++ b/a.txt
@@ -1,2 +1,2 @@
-one
+ONE
 two
@@ -10,2 +10,2 @@
 ten
-eleven
+ELEVEN
diff --git a/b.bin b/b.bin
new file mode 100644
index 0..3
Binary files /dev/null and b/b.bin differ
`

test('parsePatch splits files and hunks', () => {
  const files = parsePatch(diff)
  assert.equal(files.length, 2)
  assert.equal(files[0].path, 'a.txt')
  assert.equal(files[0].hunks.length, 2)
  assert.equal(files[1].whole, true)
  assert.deepEqual(
    itemIds(files).map((i) => i.id),
    ['F1H1', 'F1H2', 'F2']
  )
})

test('buildHunkPatch keeps only the chosen hunks', () => {
  const files = parsePatch(diff)
  const p = buildHunkPatch(files, new Map([[0, new Set([1])]]))
  assert.match(p, /^diff --git a\/a.txt/)
  assert.match(p, /ELEVEN/)
  assert.doesNotMatch(p, /ONE/)
  assert.equal(buildHunkPatch(files, new Map([[1, new Set([0])]])), '')
})
