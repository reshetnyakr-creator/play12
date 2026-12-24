import '../../editor/core.js';
import {calculateV3} from './engine.mjs';

self.onmessage = async ({data}) => {
  try {
    const editor = globalThis.Play12Editor;
    const score = data.score;
    if (data.transpose!=null && !Number.isInteger(data.transpose)) throw Error('Invalid transpose');
    if (data.transpose) for (const event of editor.events(score)) {
      if (!Number.isInteger(event.pitch?.midi)) continue;
      event.pitch.midi += data.transpose;
      if (event.pitch.midi<0 || event.pitch.midi>127) event.editor_supported=false;
    }
    const options={...data.options};
    if(options.experimentalMode||options.fullTrace) {
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(score)));
      options.scoreHash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    }
    self.postMessage({id:data.id,run:calculateV3(editor,score,data.locks,options)});
  } catch (error) {
    self.postMessage({id:data.id,error:error.message});
  }
};
