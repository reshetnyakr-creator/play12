import '../../editor/core.js';
import {calculateExperimental} from './adapter.mjs';

self.onmessage = ({data}) => {
  try {
    if (data.transpose) throw Error('Experimental worker does not support transposition');
    self.postMessage({id:data.id,run:calculateExperimental(globalThis.Play12Editor,data.score,data.locks,data.options)});
  } catch (error) {
    self.postMessage({id:data.id,error:error.message});
  }
};
