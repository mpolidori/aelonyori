(() => {
"use strict";

const { state, replaceSamples } = WS.state;

const MAX_STEPS = 200;
const MAX_BYTES = 128 * 1024 * 1024;

const undoStack = [];
const redoStack = [];

function trim(stack) {
  let bytes = stack.reduce((sum, s) => sum + s.byteLength, 0);
  while (stack.length > 1 && (stack.length > MAX_STEPS || bytes > MAX_BYTES)) {
    bytes -= stack.shift().byteLength;
  }
}

// Call once before each edit gesture or operation.
function checkpoint() {
  undoStack.push(state.samples.slice());
  redoStack.length = 0;
  trim(undoStack);
}

function undo() {
  if (!undoStack.length) return false;
  redoStack.push(state.samples);
  replaceSamples(undoStack.pop());
  return true;
}

function redo() {
  if (!redoStack.length) return false;
  undoStack.push(state.samples);
  replaceSamples(redoStack.pop());
  return true;
}

const canUndo = () => undoStack.length > 0;
const canRedo = () => redoStack.length > 0;

WS.history = { checkpoint, undo, redo, canUndo, canRedo };
})();
