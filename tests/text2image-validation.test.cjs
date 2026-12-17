const { test } = require('node:test');
const assert = require('node:assert/strict');
const { executeText2Image } = require('../dist/nodes/PicsartGeneration/execute/executeText2Image');
const { text2ImageProperties } = require('../dist/nodes/PicsartGeneration/properties/text2ImageProperties');

function fixture(overrides) {
  const calls = [];
  const values = { prompt: 'Product photo', width: 1024, height: 1024, count: 1, ...overrides };
  return { calls, context: {
    getNodeParameter: (key, index, fallback) => Object.hasOwn(values, key) ? values[key] : fallback,
    getNode: () => ({ name: 'Test', type: 'test', typeVersion: 1, parameters: {} }),
    helpers: {
      httpRequestWithAuthentication: async (credential, request) => {
        calls.push(request);
        return calls.length === 1 ? { inference_id: 'existing-test-id' } : { status: 'success', data: [{ url: 'https://example.com/image.png' }] };
      },
      httpRequest: async () => Buffer.from('fixture'),
      prepareBinaryData: async () => ({ data: 'Zml4dHVyZQ==', mimeType: 'image/png' }),
    },
  } };
}

for (const key of ['width', 'height', 'count']) {
  const minimum = key === 'count' ? 1 : 64;
  const maximum = key === 'count' ? 10 : 1024;
  for (const [label, value] of Object.entries({ below: minimum - 1, above: maximum + 1, nan: NaN, infinity: Infinity, string: '1x', blank: ' ', boolean: true, container: [], null: null })) {
    test(`${key} rejects ${label} before HTTP`, async () => {
      const { context, calls } = fixture({ [key]: value });
      await assert.rejects(executeText2Image(context, 0, []), /must be a finite number/);
      assert.equal(calls.length, 0);
    });
  }
}
for (const prompt of ['', '  ', null, 42]) {
  test(`invalid prompt ${JSON.stringify(prompt)} fails before HTTP`, async () => {
    const { context, calls } = fixture({ prompt });
    await assert.rejects(executeText2Image(context, 0, []), /Prompt is required/);
    assert.equal(calls.length, 0);
  });
}
for (const size of [64, 1024]) {
  test(`dimension boundary ${size} reaches request and returns media`, async () => {
    const { context, calls } = fixture({ width: size, height: size });
    const output = [];
    await executeText2Image(context, 0, output);
    assert.equal(calls[0].body.width, size);
    assert.equal(calls[0].body.height, size);
    assert.equal(calls.length, 2);
    assert.equal(output.length, 1);
    assert.match(JSON.stringify(output), /https:\/\/example.com\/image.png/);
  });
}
test('editor dimension bounds match the documented request bounds', () => {
  for (const key of ['width', 'height']) {
    const field = text2ImageProperties.find(p => p.name === key);
    assert.equal(field.typeOptions.minValue, 64);
    assert.equal(field.typeOptions.maxValue, 1024);
    assert.equal(field.default, 1024);
  }
});

for (const values of [{width:'1024',height:'1024',count:'2'},{width:' 64 ',height:'512',count:'1'}]) {
  test('mapped numeric text produces numeric dimensions and completed images: '+JSON.stringify(values), async()=>{
    const {context,calls}=fixture(values),output=[];
    await executeText2Image(context,0,output);
    for(const key of ['width','height','count']) assert.equal(calls[0].body[key],Number(values[key]));
    assert.equal(calls.length,2);
    assert.match(JSON.stringify(output),/https:\/\/example.com\/image.png/);
  });
}
