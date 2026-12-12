import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describeProgress } from './stages.ts';

describe('describeProgress', () => {
  it('names the first step that has not finished', () => {
    assert.equal(describeProgress({ queued: {} }), 'loading the page');
    assert.equal(
      describeProgress({ queued: {}, page_loaded: {}, screenshot: {}, hash: {} }),
      'getting the independent timestamp',
    );
    assert.equal(
      describeProgress({
        queued: {},
        page_loaded: {},
        screenshot: {},
        hash: {},
        timestamp: {},
        certificate: {},
      }),
      'finishing',
    );
  });

  it('counts the consent stages captured so far', () => {
    assert.equal(
      describeProgress({
        queued: {},
        page_loaded: {},
        frames: { pre_consent: { screenshot: {} }, post_accept: {}, post_reject: {} },
      }),
      'page loaded; consent stages captured: 1 of 3',
    );
  });

  it('says nothing when the API reported no steps', () => {
    assert.equal(describeProgress(undefined), null);
    assert.equal(describeProgress({}), null);
  });
});
