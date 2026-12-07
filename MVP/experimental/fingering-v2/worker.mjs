import '../../editor/core.js';
import {calculateExperimental} from './adapter.mjs';

self.onmessage = ({data}) => {
  try {
    const editor = globalThis.Play12Editor;
    const score = data.score;
    if (data.transpose!=null && !Number.isInteger(data.transpose)) throw Error('Invalid transpose');
    if (data.transpose) for (const event of editor.events(score)) {
      if (!Number.isInteger(event.pitch?.midi)) continue;
      event.pitch.midi += data.transpose;
      if (event.pitch.midi<0 || event.pitch.midi>127) event.editor_supported=false;
    }
    self.postMessage({id:data.id,run:calculateExperimental(editor,score,data.locks,data.options)});
  } catch (error) {
    self.postMessage({id:data.id,error:error.message});
  }
};
