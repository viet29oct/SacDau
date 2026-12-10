const express = require('express');
const { trustProxySetting } = require('../src/config/trustProxy');

describe('TRUST_PROXY', () => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['  ', undefined],
    ['true', true],
    ['FALSE', false],
    ['1', 1],
    ['loopback', 'loopback'],
    ['10.0.0.0/8, 127.0.0.1', '10.0.0.0/8, 127.0.0.1'],
  ])('%p -> %p', (raw, expected) => {
    expect(trustProxySetting(raw)).toEqual(expected);
  });

  it('giá trị đã đổi đều được Express nhận, không ném lỗi', () => {
    const app = express();
    for (const raw of ['true', '1', 'loopback']) {
      expect(() => app.set('trust proxy', trustProxySetting(raw))).not.toThrow();
    }
  });
});
