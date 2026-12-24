---
title: Add undo and redo to the editor
kind: feature
language: typescript
test: npm test
---
Add undo and redo to `Editor` in `src/editor.ts`:

- `undo()` takes back the last step and `redo()` puts it back. Both return true, or false if there was nothing to do.
- `canUndo` and `canRedo` are getters that say if there is something to do.
- Typing counts as one step: single characters that are inserted one after the other, each right behind the last one, are undone together. Any other edit is a step of its own and ends the typing. So does an undo or a redo.
- A new edit after an undo throws away what could be redone.
- The editor remembers the last 100 steps.
- `onChange` is also called after an undo or a redo that did something.

An edit that changes nothing, such as inserting an empty text, is not a step.
