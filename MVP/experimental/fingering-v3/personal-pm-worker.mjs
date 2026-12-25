import '../../editor/core.js';
import {analyzePersonalPositionMap} from './personal-position-map.mjs';
import {authorControlProfile} from './personal-frame.mjs';

self.onmessage = ({data}) => {
  try {
    const {score, locks, options = {}} = data;
    const editor = globalThis.Play12Editor;
    const started = performance.now();
    const handProfile = options.authorControl ? authorControlProfile : options.handProfile;
    const report = analyzePersonalPositionMap(editor, score, locks, {...options, handProfile});
    self.postMessage({run: {
      version: '3.0-personal-pm/1', profile: {id: 'personal-pm'}, assignments: {},
      assigned: 0, validation: {conflicts: []}, elapsed_ms: performance.now() - started,
      positionMap: report
    }});
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
